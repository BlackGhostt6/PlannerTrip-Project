const themeButtons = document.querySelectorAll("#theme-toggle-btn, #login-theme-btn");

function showToast(message, type = "success") {
    const toast = document.getElementById("form-toast");
    if (!toast) return;
    toast.textContent = message;
    toast.className = `toast show ${type}`;
    clearTimeout(showToast.timeoutId);
    showToast.timeoutId = setTimeout(() => {
        toast.className = "toast";
    }, 3500);
}

function setSubmitLoading(button, isLoading, text = "Continuar") {
    if (!button) return;
    button.disabled = isLoading;
    button.dataset.originalText = button.dataset.originalText || button.textContent.trim();
    button.textContent = isLoading ? "Enviando..." : button.dataset.originalText;
}

const cadastroForm = document.getElementById("cadastro-form");

if (cadastroForm) {
    cadastroForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const submitButton = cadastroForm.querySelector('button[type="submit"]');
        const nome = document.getElementById("nome")?.value.trim();
        const username = document.getElementById("username")?.value.trim();
        const email = document.getElementById("email")?.value.trim();
        const senha = document.getElementById("senha")?.value;
        const aceitaTermos = document.getElementById("aceita_termos")?.checked;

        if (!nome || !username || !email || !senha) {
            showToast("Preencha nome, usuário, e-mail e senha antes de continuar.", "error");
            return;
        }

        if (senha.length < 6) {
            showToast("A senha deve ter pelo menos 6 caracteres.", "error");
            return;
        }

        if (!aceitaTermos) {
            showToast("Você precisa aceitar os termos antes de continuar.", "error");
            return;
        }

        setSubmitLoading(submitButton, true);
        showToast("Enviando o código de verificação...", "success");

        const formData = new FormData(cadastroForm);

        try {
            const response = await fetch("/api/cadastro/enviar-codigo", {
                method: "POST",
                body: formData
            });

            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                setSubmitLoading(submitButton, false);
                showToast(data.erro || "Não foi possível enviar o código.", "error");
                return;
            }

            if (data.codigo_teste) {
                showToast(`Código de teste: ${data.codigo_teste}`, "success");
            } else {
                showToast("Código enviado com sucesso. Agora confirme o e-mail.", "success");
            }

            setTimeout(() => {
                window.location.href = `/verificar-email?email=${encodeURIComponent(email)}`;
            }, 1800);
        } catch (error) {
            setSubmitLoading(submitButton, false);
            showToast("Erro ao enviar o código. Tente novamente.", "error");
        }
    });
}

function syncThemeButton(button, isDarkMode) {
    const icon = button.querySelector("i");
    const label = button.querySelector("span");

    if (button.id === "theme-toggle-btn") {
        if (label) {
            label.textContent = isDarkMode ? "Modo Claro" : "Modo Escuro";
        }

        if (icon) {
            icon.classList.toggle("ph-moon", !isDarkMode);
            icon.classList.toggle("ph-sun", isDarkMode);

            if (window.matchMedia("(max-width: 768px)").matches) {
                icon.classList.remove("fa-moon", "fa-sun");
            } else {
                icon.classList.toggle("fa-moon", !isDarkMode);
                icon.classList.toggle("fa-sun", isDarkMode);
            }
        }
    }

    if (button.id === "login-theme-btn") {
        if (icon) {
            icon.classList.toggle("fa-moon", !isDarkMode);
            icon.classList.toggle("fa-sun", isDarkMode);
        }
    }
}

function applyTheme(isDarkMode) {
    document.body.classList.toggle("dark-mode", isDarkMode);
    localStorage.setItem("theme", isDarkMode ? "dark" : "light");

    themeButtons.forEach((button) => {
        syncThemeButton(button, isDarkMode);
    });
}

const savedTheme = localStorage.getItem("theme");
const shouldUseDarkTheme = savedTheme === "dark" || (!savedTheme && window.matchMedia("(prefers-color-scheme: dark)").matches);

applyTheme(shouldUseDarkTheme);

themeButtons.forEach((button) => {
    button.addEventListener("click", () => {
        const nextTheme = !document.body.classList.contains("dark-mode");
        applyTheme(nextTheme);
    });
});

document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;

    const trigger = event.target.closest("[command][commandfor]");
    if (!trigger) return;

    const command = trigger.getAttribute("command");
    if (command !== "show-modal" && command !== "close") return;

    const modal = document.getElementById(trigger.getAttribute("commandfor"));
    if (!(modal instanceof HTMLDialogElement)) return;

    event.preventDefault();

    if (command === "show-modal" && !modal.open) {
        modal.showModal();
    } else if (command === "close" && modal.open) {
        modal.close();
    }
});

const calculatorPriceInput = document.getElementById("price");
const calculatorResultInput = document.getElementById("result");
const calculatorRateInput = document.getElementById("changer");

function parseCalculatorValue(value) {
    let normalized = value
        .replace(/\s/g, "")
        .replace(/[^\d,.-]/g, "");

    if (!normalized || !/\d/.test(normalized)) return null;

    const decimalSeparator = Math.max(
        normalized.lastIndexOf(","),
        normalized.lastIndexOf(".")
    );
    if (decimalSeparator !== -1) {
        normalized = normalized
            .slice(0, decimalSeparator).replace(/[,.]/g, "") +
            "." +
            normalized.slice(decimalSeparator + 1).replace(/[,.]/g, "");
    }

    const valueAsNumber = Number(normalized);
    return Number.isFinite(valueAsNumber) && valueAsNumber >= 0
        ? valueAsNumber
        : null;
}

function formatCalculatorValue(value) {
    return value.toLocaleString("pt-BR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

if (calculatorPriceInput && calculatorResultInput && calculatorRateInput) {
    calculatorPriceInput.addEventListener("input", function() {
        const price = Number(this.value);
        const rate = Number(calculatorRateInput.value);

        if (this.value === "" || !Number.isFinite(rate) || rate <= 0) {
            calculatorResultInput.value = "";
            return;
        }

        calculatorResultInput.value = formatCalculatorValue(price / rate);
    });

    calculatorResultInput.addEventListener("input", function() {
        const value = parseCalculatorValue(this.value);
        const rate = Number(calculatorRateInput.value);

        if (value === null || !Number.isFinite(rate) || rate <= 0) {
            calculatorPriceInput.value = "";
            return;
        }

        calculatorPriceInput.value = (value * rate).toFixed(2);
    });
}

const refreshQuoteButton = document.getElementById("refresh-cotacao");
const quoteValue = document.getElementById("cotacao-valor");
const quoteVariation = document.getElementById("cotacao-variacao");
const quoteStatus = document.getElementById("cotacao-status");

function formatQuote(value) {
    const fractionDigits = value < 1 ? 4 : 3;
    return value.toLocaleString("pt-BR", {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits
    });
}

function formatQuoteVariation(value) {
    if (value === null || value === undefined) return "--";

    const rounded = Math.round(value * 10000) / 10000;
    if (rounded === 0) return "0";
    return `${rounded > 0 ? "+" : ""}${rounded.toFixed(4)}`;
}

if (refreshQuoteButton && quoteValue && quoteVariation && quoteStatus) {
    refreshQuoteButton.addEventListener("click", async function() {
        refreshQuoteButton.disabled = true;
        refreshQuoteButton.classList.add("is-loading");
        quoteStatus.textContent = "Buscando cotação...";

        try {
            const response = await fetch("/api/cotacao/atualizar", {
                method: "POST",
                headers: { "Accept": "application/json" }
            });
            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(data.erro || "Não foi possível buscar a cotação.");
            }

            quoteValue.textContent = `${quoteValue.dataset.simbolo} 1 = R$ ${formatQuote(data.cotacao)}`;
            const variation = formatQuoteVariation(data.variacao);
            quoteVariation.textContent = `${variation}${variation !== "--" && variation !== "0" ? " %" : ""}`;
            quoteStatus.textContent = "Cotação atualizada.";
        } catch (error) {
            quoteStatus.textContent = error.message || "Não foi possível buscar a cotação.";
        } finally {
            refreshQuoteButton.disabled = false;
            refreshQuoteButton.classList.remove("is-loading");
        }
    });
}

const textarea = document.getElementById("new-note");
const noteToggle = document.querySelector(".mobile-note-toggle");
const notesForm = document.getElementById("notes-txt");

if (noteToggle && textarea && notesForm) {
    noteToggle.addEventListener("click", () => {
        const isExpanded = notesForm.classList.toggle("mobile-note-open");
        noteToggle.setAttribute("aria-expanded", String(isExpanded));
        noteToggle.querySelector("span").textContent = isExpanded ? "Fechar anotação" : "Nova anotação";

        if (isExpanded) {
            textarea.focus();
        }
    });
}

if (textarea) {
    const idViagem = document.body.dataset.viagemId || null;

    textarea.addEventListener("keydown", async (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            const anotacao = textarea.value.trim();
            if (!anotacao) return;
            const resposta = await fetch("/api/anotacao", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    id_viagem: idViagem,
                    anotacao: anotacao
                })
            });
            if (resposta.ok) {
                textarea.value = "";
                location.reload();
            }
        }
    });
}

const movementForm = document.getElementById("movement");
if (movementForm) {
    const movementError = document.getElementById("movement-error");

    movementForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        if (!movementForm.reportValidity()) {
            return;
        }

        const formData = new FormData(movementForm);

        try {
            const response = await fetch("/api/movimentacao", {
                method: "POST",
                body: formData
            });

            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                if (movementError) {
                    movementError.textContent = data.erro || "Não foi possível registrar a movimentação.";
                    movementError.hidden = false;
                }
                return;
            }

            window.location.reload();
        } catch (error) {
            if (movementError) {
                movementError.textContent = "Erro ao registrar a movimentação.";
                movementError.hidden = false;
            }
        }
    });
}

async function apiRequest(url, method, body) {
    const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined
    });
    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.erro || "Não foi possível concluir a operação.");
    }
    return response;
}

document.querySelectorAll(".edit-note-btn").forEach((button) => {
    button.addEventListener("click", () => {
        const note = button.closest("[data-note-id]");
        const modal = document.getElementById("edit-note-modal");
        document.getElementById("edit-note-id").value = note.dataset.noteId;
        document.getElementById("edit-note-text").value = note.querySelector("p").textContent.trim();
        modal.showModal();
    });
});

document.querySelectorAll(".delete-note-btn").forEach((button) => {
    button.addEventListener("click", async () => {
        const note = button.closest("[data-note-id]");
        if (!confirm("Excluir esta anotação?")) return;
        try {
            await apiRequest(`/api/anotacao/${note.dataset.noteId}`, "DELETE");
            location.reload();
        } catch (error) {
            alert(error.message);
        }
    });
});

const editNoteForm = document.getElementById("edit-note-form");
if (editNoteForm) {
    editNoteForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
            await apiRequest(`/api/anotacao/${document.getElementById("edit-note-id").value}`, "PUT", {
                anotacao: document.getElementById("edit-note-text").value.trim()
            });
            location.reload();
        } catch (error) {
            alert(error.message);
        }
    });
}

document.querySelectorAll(".edit-trip-btn").forEach((button) => {
    button.addEventListener("click", () => {
        const trip = button.closest("[data-trip-id]");
        document.getElementById("edit-trip-id").value = trip.dataset.tripId;
        document.getElementById("edit-destino").value = trip.dataset.destination;
        document.getElementById("edit-data-viagem").value = trip.dataset.start;
        document.getElementById("edit-data-volta").value = trip.dataset.end;
        document.getElementById("edit-trip-modal").showModal();
    });
});

document.querySelectorAll(".delete-trip-btn").forEach((button) => {
    button.addEventListener("click", async () => {
        const trip = button.closest("[data-trip-id]");
        if (!confirm("Excluir esta viagem e todas as suas anotações e movimentações?")) return;
        try {
            await apiRequest(`/api/viagem/${trip.dataset.tripId}`, "DELETE");
            location.href = "/inicio";
        } catch (error) {
            alert(error.message);
        }
    });
});

const editTripForm = document.getElementById("edit-trip-form");
if (editTripForm) {
    editTripForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
            await apiRequest(`/api/viagem/${document.getElementById("edit-trip-id").value}`, "PUT", {
                destino: document.getElementById("edit-destino").value,
                data_viagem: document.getElementById("edit-data-viagem").value,
                data_volta: document.getElementById("edit-data-volta").value
            });
            location.reload();
        } catch (error) {
            alert(error.message);
        }
    });
}

function bindTripDateValidation(startInputId, endInputId) {
    const startInput = document.getElementById(startInputId);
    const endInput = document.getElementById(endInputId);

    if (!startInput || !endInput) return;

    const today = new Date().toISOString().split("T")[0];
    startInput.min = today;
    endInput.min = today;

    const syncMinDate = () => {
        if (startInput.value) {
            if (startInput.value < today) {
                startInput.value = today;
            }
            endInput.min = startInput.value;
            if (endInput.value && endInput.value < startInput.value) {
                endInput.value = startInput.value;
            }
        } else {
            endInput.min = today;
        }
    };

    startInput.addEventListener("change", syncMinDate);
    endInput.addEventListener("change", () => {
        if (startInput.value && endInput.value && endInput.value < startInput.value) {
            endInput.value = startInput.value;
        }
    });

    syncMinDate();
}

bindTripDateValidation("data_viagem", "data_volta");
bindTripDateValidation("edit-data-viagem", "edit-data-volta");

const profileForm = document.getElementById("profile-form");
if (profileForm) {
    profileForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
            await apiRequest(`/api/usuario/${profileForm.dataset.userId}`, "PUT", {
                nome: document.getElementById("profile-name").value.trim(),
                username: document.getElementById("profile-user").value.trim(),
                email: document.getElementById("profile-email").value.trim(),
                senha: document.getElementById("profile-password").value
            });
            location.reload();
        } catch (error) {
            alert(error.message);
        }
    });
}

const deleteAccountButton = document.getElementById("delete-account-btn");
if (deleteAccountButton) {
    deleteAccountButton.addEventListener("click", async () => {
        if (!confirm("Excluir sua conta, viagens e anotações permanentemente?")) return;
        try {
            await apiRequest(`/api/usuario/${deleteAccountButton.dataset.userId}`, "DELETE");
            location.href = "/login";
        } catch (error) {
            alert(error.message);
        }
    });
}

const changePasswordButton = document.getElementById("change-password-btn");
if (changePasswordButton) {
    changePasswordButton.addEventListener("click", () => {
        const email = changePasswordButton.dataset.userEmail;
        if (!email) return;
        window.location.href = `/esqueci-senha?email=${encodeURIComponent(email)}`;
    });
}

const toggleSenha = document.getElementById("toggleSenha");
const senha = document.getElementById("senha");

if (toggleSenha && senha) {
    toggleSenha.addEventListener("click", () => {
        const visivel = senha.type === "text";

        senha.type = visivel ? "password" : "text";

        toggleSenha.innerHTML = visivel
            ? '<i class="ph ph-eye"></i>'
            : '<i class="ph ph-eye-slash"></i>';
    });
}