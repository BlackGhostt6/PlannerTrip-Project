
import logging
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

from mysql.connector import Error as MySQLDatabaseError
import requests

from database import close, connection

FRANKFURTER_API_URL = "https://api.frankfurter.dev/v2/rate"
AWESOME_API_URL = "https://economia.awesomeapi.com.br/json/last"
CACHE_TTL = timedelta(hours=6)
REFRESH_LEASE_SECONDS = 60
DEFAULT_RETRY_DELAY = timedelta(minutes=5)
CACHE_TABLE = "currency_quote_cache"

logger = logging.getLogger(__name__)

_refresh_lock = threading.Lock()
_refreshing_quotes = set()
_refresh_executor = ThreadPoolExecutor(
    max_workers=1,
    thread_name_prefix="currency-refresh",
)


def _read_cached_quote(origem, destino):
    conn, cursor = connection()
    try:
        cursor.execute(f"""
            SELECT
                rate,
                variation,
                updated_at,
                updated_at IS NOT NULL
                    AND updated_at >= DATE_SUB(
                        UTC_TIMESTAMP(),
                        INTERVAL {int(CACHE_TTL.total_seconds() // 3600)} HOUR
                    ),
                retry_after IS NULL OR retry_after <= UTC_TIMESTAMP()
            FROM {CACHE_TABLE}
            WHERE base_currency = %s AND quote_currency = %s
        """, (origem, destino))
        row = cursor.fetchone()
    finally:
        close(conn, cursor)

    if row is None:
        return None

    return {
        "valor": float(row[0]) if row[0] is not None else None,
        "variacao": float(row[1]) if row[1] is not None else None,
        "atualizado": row[2],
        "fresca": bool(row[3]),
        "pode_atualizar": bool(row[4]),
    }


def _claim_refresh(origem, destino, force=False):
    retry_condition = "" if force else """
              AND (retry_after IS NULL OR retry_after <= UTC_TIMESTAMP())
        """
    conn, cursor = connection()
    try:
        cursor.execute(f"""
            INSERT IGNORE INTO {CACHE_TABLE} (base_currency, quote_currency)
            VALUES (%s, %s)
        """, (origem, destino))
        cursor.execute(f"""
            UPDATE {CACHE_TABLE}
            SET refresh_lease_until = DATE_ADD(
                UTC_TIMESTAMP(), INTERVAL {REFRESH_LEASE_SECONDS} SECOND
            )
            WHERE base_currency = %s
              AND quote_currency = %s
              AND (refresh_lease_until IS NULL OR refresh_lease_until < UTC_TIMESTAMP())
              {retry_condition}
        """, (origem, destino))
        claimed = cursor.rowcount == 1
        conn.commit()
        return claimed
    except MySQLDatabaseError:
        conn.rollback()
        raise
    finally:
        close(conn, cursor)


def _save_quote(origem, destino, valor, variacao):
    conn, cursor = connection()
    try:
        cursor.execute(f"""
            SELECT rate
            FROM {CACHE_TABLE}
            WHERE base_currency = %s AND quote_currency = %s
            FOR UPDATE
        """, (origem, destino))
        cacheada = cursor.fetchone()
        cotacao_anterior = cacheada[0] if cacheada else None
        if cotacao_anterior is not None and float(cotacao_anterior) > 0:
            cotacao_anterior = float(cotacao_anterior)
            variacao = round(
                ((valor - cotacao_anterior) / cotacao_anterior) * 100,
                4,
            )

        cursor.execute(f"""
            UPDATE {CACHE_TABLE}
            SET rate = %s,
                variation = %s,
                updated_at = UTC_TIMESTAMP(),
                refresh_lease_until = NULL,
                retry_after = CASE
                    WHEN %s IS NULL THEN DATE_ADD(
                        UTC_TIMESTAMP(),
                        INTERVAL {int(DEFAULT_RETRY_DELAY.total_seconds())} SECOND
                    )
                    ELSE NULL
                END
            WHERE base_currency = %s AND quote_currency = %s
        """, (valor, variacao, variacao, origem, destino))
        conn.commit()
        return variacao
    except MySQLDatabaseError:
        conn.rollback()
        raise
    finally:
        close(conn, cursor)


def _release_refresh(origem, destino, retry_after):
    conn, cursor = connection()
    try:
        cursor.execute(f"""
            UPDATE {CACHE_TABLE}
            SET refresh_lease_until = NULL, retry_after = %s
            WHERE base_currency = %s AND quote_currency = %s
        """, (retry_after, origem, destino))
        conn.commit()
    except MySQLDatabaseError:
        conn.rollback()
        raise
    finally:
        close(conn, cursor)


def _fetch_frankfurter(origem, destino):
    resposta = requests.get(
        f"{FRANKFURTER_API_URL}/{origem}/{destino}",
        timeout=(3, 8),
        headers={"Accept": "application/json"},
    )
    resposta.raise_for_status()
    valor = float(resposta.json()["rate"])
    if not math.isfinite(valor) or valor <= 0:
        raise ValueError("Cotação inválida da Frankfurter")
    return valor, None


def _fetch_awesomeapi(origem, destino):
    par = f"{origem}-{destino}"
    resposta = requests.get(
        f"{AWESOME_API_URL}/{par}",
        timeout=(3, 8),
        headers={"Accept": "application/json"},
    )
    resposta.raise_for_status()
    dados = resposta.json().get(par.replace("-", ""))
    if not dados or "bid" not in dados:
        raise ValueError("Resposta inválida da AwesomeAPI")

    valor = float(dados["bid"])
    variacao_bruta = dados.get("pctChange")
    variacao = float(variacao_bruta) if variacao_bruta not in (None, "") else None
    if (
        not math.isfinite(valor)
        or valor <= 0
        or (variacao is not None and not math.isfinite(variacao))
    ):
        raise ValueError("Cotação inválida da AwesomeAPI")
    return valor, variacao


def _buscar_cotacao(origem, destino):
    provedores = (
        ("Frankfurter", _fetch_frankfurter),
        ("AwesomeAPI", _fetch_awesomeapi),
    )
    ultimo_erro = None

    for provedor, buscar in provedores:
        inicio = time.perf_counter()
        try:
            resultado = buscar(origem, destino)
        except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError) as exc:
            ultimo_erro = exc
            logger.warning(
                "Provedor de cotação %s falhou para %s-%s em %.2f ms: %r",
                provedor,
                origem,
                destino,
                (time.perf_counter() - inicio) * 1000,
                exc,
            )
            continue

        logger.info(
            "Provedor de cotação %s respondeu para %s-%s em %.2f ms",
            provedor,
            origem,
            destino,
            (time.perf_counter() - inicio) * 1000,
        )
        return resultado

    if ultimo_erro is not None:
        raise ultimo_erro
    raise RuntimeError("Nenhum provedor de cotação está configurado.")


def _get_rate_limit_expiry(error, now):
    resposta = getattr(error, "response", None)

    if getattr(resposta, "status_code", None) == 429:
        retry_after = resposta.headers.get("Retry-After")
    else:
        retry_after = None

    if retry_after:
        try:
            segundos = max(float(retry_after), 0)
            return now + timedelta(seconds=segundos)

        except ValueError:
            try:
                data_retentativa = parsedate_to_datetime(retry_after)
                if data_retentativa.tzinfo is not None:
                    data_retentativa = data_retentativa.astimezone(
                        timezone.utc
                    ).replace(tzinfo=None)
                return data_retentativa

            except (TypeError, ValueError, OverflowError):
                pass

    return now + DEFAULT_RETRY_DELAY


def _refresh_quote(origem, destino, force=False):
    chave = f"{origem}_{destino}"
    try:
        if not _claim_refresh(origem, destino, force=force):
            logger.info("Atualização da cotação %s ignorada; já existe uma ativa.", chave)
            return

        inicio = time.perf_counter()
        try:
            valor, variacao = _buscar_cotacao(origem, destino)
        except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError) as exc:
            agora_utc = datetime.now(timezone.utc).replace(tzinfo=None)
            retentar_em = _get_rate_limit_expiry(exc, agora_utc)
            _release_refresh(origem, destino, retentar_em)
            logger.warning(
                "Atualização da cotação %s falhou em %.2f ms; cotação anterior mantida: %r",
                chave,
                (time.perf_counter() - inicio) * 1000,
                exc,
            )
            return

        variacao = _save_quote(origem, destino, valor, variacao)
        logger.info(
            "Atualização da cotação %s concluída em %.2f ms",
            chave,
            (time.perf_counter() - inicio) * 1000,
        )
    except MySQLDatabaseError:
        logger.exception("Falha MySQL durante atualização em segundo plano da cotação %s.", chave)
        raise
    finally:
        with _refresh_lock:
            _refreshing_quotes.discard(chave)


def refresh_quote_now(origem, destino):
    origem = origem.upper()
    destino = destino.upper()

    if origem == destino:
        return {"valor": 1.0, "variacao": 0.0}

    if not _claim_refresh(origem, destino, force=True):
        return None

    inicio = time.perf_counter()
    try:
        valor, variacao = _buscar_cotacao(origem, destino)
    except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError) as exc:
        agora_utc = datetime.now(timezone.utc).replace(tzinfo=None)
        retentar_em = _get_rate_limit_expiry(exc, agora_utc)
        _release_refresh(origem, destino, retentar_em)
        logger.warning(
            "Atualização manual da cotação %s_%s falhou em %.2f ms: %r",
            origem,
            destino,
            (time.perf_counter() - inicio) * 1000,
            exc,
        )
        raise

    variacao_salva = _save_quote(origem, destino, valor, variacao)
    if isinstance(variacao_salva, (int, float)):
        variacao = variacao_salva
    logger.info(
        "Atualização manual da cotação %s_%s concluída em %.2f ms",
        origem,
        destino,
        (time.perf_counter() - inicio) * 1000,
    )
    return {"valor": valor, "variacao": variacao}


def _schedule_refresh(origem, destino):
    chave = f"{origem}_{destino}"
    with _refresh_lock:
        if chave in _refreshing_quotes:
            return False
        _refreshing_quotes.add(chave)

    try:
        _refresh_executor.submit(_refresh_quote, origem, destino)
    except RuntimeError:
        with _refresh_lock:
            _refreshing_quotes.discard(chave)
        logger.exception("Não foi possível agendar atualização da cotação %s.", chave)
        return False
    return True


def get_cotacao_info(origem, destino):
    origem = origem.upper()
    destino = destino.upper()

    if origem == destino:
        return {"valor": 1.0, "variacao": 0.0, "desatualizada": False}

    inicio = time.perf_counter()
    cacheada = _read_cached_quote(origem, destino)

    if cacheada is None:
        valor = None
        variacao = None
        desatualizada = False
        pode_atualizar = True
    else:
        valor = cacheada["valor"]
        variacao = cacheada["variacao"]
        desatualizada = valor is not None and not cacheada["fresca"]
        pode_atualizar = (
            (not cacheada["fresca"] or cacheada["variacao"] is None)
            and cacheada["pode_atualizar"]
        )

    atualizacao_agendada = (
        _schedule_refresh(origem, destino)
        if pode_atualizar
        else False
    )
    logger.info(
        "Cotação %s-%s servida do cache MySQL em %.2f ms; stale=%s; refresh_agendado=%s",
        origem,
        destino,
        (time.perf_counter() - inicio) * 1000,
        desatualizada,
        atualizacao_agendada,
    )
    return {
        "valor": valor,
        "variacao": variacao,
        "desatualizada": desatualizada,
    }


def get_cotacao(origem, destino):
    return get_cotacao_info(origem, destino)["valor"]


def get_variacao_cotacao(origem, destino):
    variacao = get_cotacao_info(origem, destino)["variacao"]

    if variacao is None:
        return None

    variacao = round(variacao, 4)

    if variacao > 0:
        return f"+{variacao:.4f}"

    if variacao < 0:
        return f"{variacao:.4f}"

    return "0"


def moeda(valor):
    return f"{valor:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def moeda_cotacao(valor):
    if valor is None:
        return "--"

    if valor < 1:
        return f"{valor:,.4f}".replace(",", "X").replace(".", ",").replace("X", ".")

    return f"{valor:,.3f}".replace(",", "X").replace(".", ",").replace("X", ".")
