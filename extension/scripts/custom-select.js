// A drawn replacement for <select>. The native element stays in the page,
// hidden, as the source of truth: code keeps reading and writing
// select.value and listening for "change", and the drawn control follows it.
// Keyboard and screen reader behaviour follow the ARIA select-only combobox.

const CHEVRON = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>';
const CHECK = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2 6.5 4.75 9 10 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>';
const NATIVE_VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
const NATIVE_INDEX = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex");
const TYPEAHEAD_RESET_MS = 600;

let nextId = 0;
let openControl = null;

const findScrollBounds = (element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
        const { overflowY } = getComputedStyle(node);
        if (overflowY === "auto" || overflowY === "scroll") {
            return node.getBoundingClientRect();
        }
    }
    return { top: 0, bottom: window.innerHeight };
};

export function enhanceSelect(select) {
    if (!select || select.dataset.enhanced) {
        return null;
    }
    select.dataset.enhanced = "true";
    const document = select.ownerDocument;
    const id = `select-${nextId += 1}`;

    const wrapper = document.createElement("div");
    wrapper.className = "select";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.id = `${id}-trigger`;
    trigger.className = "select-trigger";
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", `${id}-list`);
    const label = document.createElement("span");
    label.className = "select-value";
    const chevron = document.createElement("span");
    chevron.className = "select-chevron";
    chevron.innerHTML = CHEVRON;
    trigger.append(label, chevron);
    const list = document.createElement("ul");
    list.id = `${id}-list`;
    list.className = "select-menu";
    list.setAttribute("role", "listbox");
    list.tabIndex = -1;
    list.hidden = true;

    select.before(wrapper);
    wrapper.append(select, trigger, list);
    select.hidden = true;
    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");

    // A <label for> that pointed at the select now names the trigger.
    if (select.id) {
        document.querySelectorAll(`label[for="${select.id}"]`).forEach((node) => {
            node.htmlFor = trigger.id;
        });
    }

    let activeIndex = -1;
    let typeahead = "";
    let typeaheadTimer = 0;

    const options = () => Array.from(select.options);
    const isEnabled = (option) => option && !option.disabled;

    const render = () => {
        const selected = select.options[NATIVE_INDEX.get.call(select)];
        label.textContent = selected?.textContent || "";
        trigger.disabled = select.disabled;
        list.replaceChildren(...options().map((option, index) => {
            const item = document.createElement("li");
            item.id = `${id}-option-${index}`;
            item.className = "select-option";
            item.setAttribute("role", "option");
            item.dataset.index = String(index);
            item.setAttribute("aria-selected", String(option.selected));
            if (option.disabled) {
                item.setAttribute("aria-disabled", "true");
            }
            const mark = document.createElement("span");
            mark.className = "select-check";
            mark.innerHTML = CHECK;
            const text = document.createElement("span");
            text.textContent = option.textContent;
            item.append(mark, text);
            return item;
        }));
        if (!list.hidden) {
            setActive(activeIndex, { scroll: false });
        }
    };

    const setActive = (index, { scroll = true } = {}) => {
        activeIndex = index;
        list.querySelectorAll(".select-option").forEach((item) => {
            item.classList.toggle("is-active", Number(item.dataset.index) === index);
        });
        const active = list.querySelector(`#${id}-option-${index}`);
        if (active) {
            trigger.setAttribute("aria-activedescendant", active.id);
            if (scroll) {
                active.scrollIntoView({ block: "nearest" });
            }
        } else {
            trigger.removeAttribute("aria-activedescendant");
        }
    };

    const step = (from, direction) => {
        const all = options();
        for (let index = from + direction; index >= 0 && index < all.length; index += direction) {
            if (isEnabled(all[index])) {
                return index;
            }
        }
        return from;
    };

    const placeMenu = () => {
        // Open upward when the space below, inside the scrolling area, is
        // too small for the list and there is more room above.
        list.classList.remove("is-above");
        const bounds = findScrollBounds(wrapper);
        const rect = trigger.getBoundingClientRect();
        const below = bounds.bottom - rect.bottom;
        const above = rect.top - bounds.top;
        if (list.offsetHeight > below - 8 && above > below) {
            list.classList.add("is-above");
        }
    };

    const open = () => {
        if (trigger.disabled || !list.hidden) {
            return;
        }
        openControl?.close();
        openControl = control;
        render();
        list.hidden = false;
        wrapper.classList.add("is-open");
        trigger.setAttribute("aria-expanded", "true");
        placeMenu();
        const current = NATIVE_INDEX.get.call(select);
        setActive(current >= 0 ? current : step(-1, 1));
        document.addEventListener("pointerdown", handleOutside, true);
    };

    const close = ({ focus = false } = {}) => {
        if (list.hidden) {
            return;
        }
        list.hidden = true;
        wrapper.classList.remove("is-open");
        trigger.setAttribute("aria-expanded", "false");
        trigger.removeAttribute("aria-activedescendant");
        document.removeEventListener("pointerdown", handleOutside, true);
        if (openControl === control) {
            openControl = null;
        }
        if (focus) {
            trigger.focus();
        }
    };

    const choose = (index) => {
        const option = select.options[index];
        if (!isEnabled(option)) {
            return;
        }
        const changed = NATIVE_INDEX.get.call(select) !== index;
        NATIVE_INDEX.set.call(select, index);
        render();
        close({ focus: true });
        if (changed) {
            select.dispatchEvent(new Event("input", { bubbles: true }));
            select.dispatchEvent(new Event("change", { bubbles: true }));
        }
    };

    const matchTypeahead = (key) => {
        window.clearTimeout(typeaheadTimer);
        typeahead += key.toLowerCase();
        typeaheadTimer = window.setTimeout(() => {
            typeahead = "";
        }, TYPEAHEAD_RESET_MS);
        const all = options();
        const start = Math.max(activeIndex, NATIVE_INDEX.get.call(select));
        const order = [...all.keys()].map((offset) => (start + 1 + offset) % all.length);
        const repeated = typeahead.length > 1 && [...typeahead].every((char) => char === typeahead[0]);
        const query = repeated ? typeahead[0] : typeahead;
        return order.find((index) => isEnabled(all[index]) &&
            all[index].textContent.trim().toLowerCase().startsWith(query)) ?? -1;
    };

    function handleOutside(event) {
        if (!wrapper.contains(event.target)) {
            close();
        }
    }

    trigger.addEventListener("click", () => {
        if (list.hidden) {
            open();
        } else {
            close();
        }
    });

    trigger.addEventListener("keydown", (event) => {
        const isOpen = !list.hidden;
        const last = options().length - 1;
        switch (event.key) {
            case "ArrowDown":
            case "ArrowUp":
                event.preventDefault();
                if (!isOpen) {
                    open();
                } else if (event.altKey && event.key === "ArrowUp") {
                    choose(activeIndex);
                } else {
                    setActive(step(activeIndex, event.key === "ArrowDown" ? 1 : -1));
                }
                return;
            case "Home":
            case "End":
                if (isOpen) {
                    event.preventDefault();
                    setActive(event.key === "Home" ? step(-1, 1) : step(last + 1, -1));
                }
                return;
            case "PageDown":
            case "PageUp":
                if (isOpen) {
                    event.preventDefault();
                    let index = activeIndex;
                    for (let count = 0; count < 10; count += 1) {
                        index = step(index, event.key === "PageDown" ? 1 : -1);
                    }
                    setActive(index);
                }
                return;
            case "Enter":
            case " ":
                if (event.key === " " && typeahead) {
                    break;
                }
                event.preventDefault();
                if (isOpen) {
                    choose(activeIndex);
                } else {
                    open();
                }
                return;
            case "Escape":
                if (isOpen) {
                    // Keep a surrounding dialog open.
                    event.preventDefault();
                    event.stopPropagation();
                    close();
                }
                return;
            case "Tab":
                close();
                return;
            default:
                break;
        }
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const index = matchTypeahead(event.key);
            if (index < 0) {
                return;
            }
            event.preventDefault();
            if (isOpen) {
                setActive(index);
            } else {
                choose(index);
            }
        }
    });

    list.addEventListener("pointermove", (event) => {
        const item = event.target.closest(".select-option");
        if (item && item.getAttribute("aria-disabled") !== "true") {
            const index = Number(item.dataset.index);
            if (index !== activeIndex) {
                setActive(index, { scroll: false });
            }
        }
    });
    // Keep focus on the trigger while the pointer is down on the list.
    list.addEventListener("pointerdown", (event) => event.preventDefault());
    list.addEventListener("click", (event) => {
        // The list sits inside a <label>; without this the click would also
        // activate the label, which clicks the trigger and reopens the menu.
        event.preventDefault();
        const item = event.target.closest(".select-option");
        if (item) {
            choose(Number(item.dataset.index));
        }
    });

    // Follow every change made from code: a direct value or index write,
    // replaced options, or a disabled flag set while the page is busy.
    Object.defineProperty(select, "value", {
        configurable: true,
        get() {
            return NATIVE_VALUE.get.call(this);
        },
        set(value) {
            NATIVE_VALUE.set.call(this, value);
            render();
        }
    });
    Object.defineProperty(select, "selectedIndex", {
        configurable: true,
        get() {
            return NATIVE_INDEX.get.call(this);
        },
        set(value) {
            NATIVE_INDEX.set.call(this, value);
            render();
        }
    });
    new MutationObserver(render).observe(select, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled", "selected", "label"]
    });

    const control = { open, close, render, trigger };
    render();
    return control;
}

export const enhanceSelects = (root = document) =>
    Array.from(root.querySelectorAll("select")).map(enhanceSelect).filter(Boolean);
