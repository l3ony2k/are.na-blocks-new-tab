// The new tab people can play with, and the small demos below it. The pictures
// are our own; nothing is asked of Are.na until someone loads a channel.
(() => {
    const $ = (id) => document.getElementById(id);
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const make = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    };
    const picture = (name, title, type = "Image") => ({ title, type, image: `./art/${name}.webp` });
    const words = (text, title) => ({ title, type: "Text", text });

    const CHANNELS = {
        forms: [picture("moon", "Moon, two colours"), picture("torus", "Torus"), picture("flower", "Seven petals"), picture("computer", "Terminal, idle")],
        patterns: [picture("waves", "Two stones in a pond"), picture("rule-30", "Rule 30"), picture("tunnel", "Tunnel"), picture("cells", "Cells")],
        places: [picture("contours", "Contour lines"), picture("ridge", "Ridge at dusk"), picture("galaxy", "Spiral"), picture("signal", "Signal, 26 rows")]
    };
    const SAMPLE = [
        ...Object.values(CHANNELS).flat(),
        words("Collections are never finished. They only stop growing for a while.", "On collecting"),
        words("You saved this for a reason. Here it is again.", "Note to self")
    ];
    const MAX_TABS = matchMedia("(max-width: 767px)").matches ? 3 : 5;
    const GAP = 18;

    const demo = $("demo");
    const area = $("demo-area");
    const panel = $("panel");
    const show = { title: true, info: true, bookmarks: true, clock: false };
    let pool = SAMPLE;
    let source = "";
    let bag = [];
    let count = 1;
    let tabs = [];
    let current = null;
    let nextId = 1;

    /* --- Blocks ------------------------------------------------------------ */

    // Every block comes up once before any comes up again.
    const draw = (amount) => {
        const picked = [];
        while (picked.length < Math.min(amount, pool.length)) {
            if (!bag.length) bag = pool.filter((block) => !picked.includes(block)).sort(() => Math.random() - 0.5);
            picked.push(bag.pop());
        }
        return picked;
    };

    const card = (block, index) => {
        const node = make("article", "block-card");
        node.style.setProperty("--i", index);
        const main = make("div", "block-main");
        if (block.image) {
            const image = make("img");
            image.alt = block.title;
            image.decoding = "async";
            image.src = block.image;
            main.append(image);
        } else {
            main.append(make("div", "text-tile", block.text));
        }
        node.append(main);
        const info = make("div", "block-info");
        if (show.title) info.append(make("h3", "block-title", block.title));
        if (show.info) {
            const meta = make("div", "block-meta-row");
            // Small cards hide the names and keep the facts.
            const fact = (tag, name, value) => {
                const item = make(tag);
                item.append(make("span", "fact-name", `${name}: `), value);
                meta.append(item);
                return item;
            };
            if (block.date) fact("span", "Created", block.date);
            if (block.id) {
                const link = fact("a", "Block", `#${block.id}`);
                link.href = `https://www.are.na/block/${block.id}`;
                link.target = "_blank";
                link.rel = "noopener";
            }
            fact("span", "Type", block.type);
            info.append(meta);
        }
        if (info.childElementCount) node.append(info);
        return node;
    };

    // Cards per row for each amount. The small pictures under "One block or
    // six" are drawn from the same table, so they always match the demo.
    const narrow = matchMedia("(max-width: 767px)");
    const shapeOf = (amount) => [[], [1], [2], narrow.matches ? [2, 1] : [3], [2, 2], [3, 2], [3, 3]][amount];

    // The largest cards that fit, found by measuring them: titles and details
    // take one line or three, so their height cannot be known beforehand.
    const fit = (lines, smallest, gap) => {
        const width = area.clientWidth - 32;
        const height = area.clientHeight - 32;
        const columns = lines[0].length;
        const widest = Math.floor((width - (columns - 1) * gap) / columns);
        for (let size = Math.min(420, widest); size >= smallest; size -= 4) {
            area.style.setProperty("--tile-size", `${size}px`);
            area.classList.toggle("is-compact", size < 190);
            const tall = lines.reduce((sum, line) => sum + Math.max(...line.map((node) => node.offsetHeight)) + gap, -gap);
            if (tall <= height) return true;
        }
        return false;
    };

    const layout = (cards) => {
        const rest = cards.slice();
        const lines = shapeOf(cards.length).map((amount) => rest.splice(0, amount));
        area.classList.remove("is-tiny");
        area.replaceChildren(...lines.map((line) => {
            const row = make("div", "block-row");
            row.append(...line);
            return row;
        }));
        // Cards that come out very small drop their details and most margins.
        if (!fit(lines, 110, GAP)) {
            area.classList.add("is-tiny");
            fit(lines, 60, 10);
        }
    };

    const paint = (fresh = false) => {
        area.classList.toggle("is-fresh", fresh && !calm);
        layout(current.blocks.map(card));
        const strip = tabs.map((tab) => {
            const item = make("div", "tab");
            const open = make("button", "tab-open", tab.blocks[0].title || "New tab");
            open.type = "button";
            open.setAttribute("role", "tab");
            open.setAttribute("aria-selected", String(tab === current));
            open.addEventListener("click", () => {
                stop();
                current = tab;
                paint();
            });
            item.append(open);
            if (tabs.length > 1) {
                const close = make("button", "tab-close");
                close.type = "button";
                close.setAttribute("aria-label", `Close ${open.textContent}`);
                close.innerHTML = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5l6 6M11 5l-6 6"/></svg>';
                close.addEventListener("click", () => {
                    stop();
                    const at = tabs.indexOf(tab);
                    tabs = tabs.filter((other) => other !== tab);
                    if (tab === current) current = tabs[Math.min(at, tabs.length - 1)];
                    paint();
                });
                item.append(close);
            }
            return item;
        });
        $("tabs").replaceChildren(...strip);
        $("demo-count").textContent = `${pool.length} blocks${source ? ` from ${source}` : ""}`;
    };

    const open = () => {
        current = { id: nextId, blocks: draw(count) };
        nextId += 1;
        tabs = [...tabs, current].slice(-MAX_TABS);
        paint(true);
    };

    const setCount = (value) => {
        count = value;
        panel.elements.count.value = String(value);
        const kept = current.blocks.slice(0, value);
        const more = draw(value + kept.length).filter((block) => !kept.includes(block));
        current.blocks = [...kept, ...more].slice(0, value);
        paint();
    };

    /* --- Opening scene: three tabs, then it waits. Any touch ends it. ------- */
    let timers = [];
    function stop() {
        timers.forEach(clearTimeout);
        timers = [];
    }

    $("add-tab").addEventListener("click", () => {
        stop();
        open();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key.toLowerCase() !== "t" || event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.target.closest("input[type=text], [popover]")) return;
        stop();
        open();
    });
    demo.addEventListener("pointerdown", stop);
    demo.addEventListener("focusin", stop);

    panel.addEventListener("change", (event) => {
        const { name, value, checked, dataset } = event.target;
        if (name === "count") setCount(Number(value));
        if (dataset.show) {
            show[dataset.show] = checked;
            demo.dataset.bookmarks = show.bookmarks ? "on" : "off";
            document.querySelector(".demo-clock").hidden = !show.clock;
            $("demo-top").hidden = !show.bookmarks && !show.clock;
            paint();
        }
    });
    $("panel-toggle").addEventListener("click", (event) => {
        const closed = demo.classList.toggle("is-closed");
        event.currentTarget.setAttribute("aria-expanded", String(!closed));
        paint();
    });
    $("reading-menu").addEventListener("click", (event) => event.target.closest("button") && $("reading-menu").hidePopover());
    let menuTop = 0;
    const menuButton = document.querySelector("[popovertarget=reading-menu]");
    $("reading-menu").addEventListener("beforetoggle", (event) => {
        if (event.newState !== "open") return;
        const box = menuButton.getBoundingClientRect();
        menuTop = box.top;
        $("reading-menu").style.left = `${Math.min(box.left, innerWidth - 190)}px`;
        $("reading-menu").style.top = `${box.bottom + 4}px`;
    });
    // The menu hangs from a button that scrolls with the page.
    document.querySelector(".site-main").addEventListener("scroll", () => {
        const menu = $("reading-menu");
        if (menu.matches(":popover-open") && Math.abs(menuButton.getBoundingClientRect().top - menuTop) > 4) menu.hidePopover();
    }, { passive: true });

    /* --- Someone's own channel --------------------------------------------- */
    const note = $("source-note");
    const hint = [...note.childNodes];
    const say = (text, bad = false) => {
        note.classList.toggle("is-bad", bad);
        note.replaceChildren(text);
    };
    const slugOf = (text) => {
        const value = text.trim().replace(/[?#].*$/, "").replace(/\/+$/, "");
        const slug = value.split("/").pop().toLowerCase().replace(/\s+/g, "-");
        return /^[\p{L}\p{N}_-]+$/u.test(slug) ? slug : "";
    };
    const secure = (address) => (/^https:\/\//.test(address || "") ? address : "");
    const readBlock = (item) => {
        const image = secure(item.image?.medium?.src || item.image?.small?.src_2x || item.image?.src);
        const text = item.type === "Text" ? String(item.content?.plain || "").trim().slice(0, 400) : "";
        if (!image && !text) return null;
        return { id: Number(item.id) || 0, title: item.title || "Untitled", type: item.type, image: image || undefined, text, date: String(item.created_at || "").slice(0, 10) };
    };
    let request = null;
    const load = async (text) => {
        const slug = slugOf(text);
        if (!slug) {
            say("Paste a link such as are.na/lok/ephemeral-visions", true);
            return;
        }
        request?.abort();
        const mine = new AbortController();
        request = mine;
        say("Loading");
        const timeout = setTimeout(() => mine.abort("slow"), 15000);
        try {
            const response = await fetch(`https://api.are.na/v3/channels/${encodeURIComponent(slug)}/contents?per=60`, { signal: mine.signal });
            if (!response.ok) throw new Error(String(response.status));
            const blocks = ((await response.json()).data || []).map(readBlock).filter(Boolean);
            if (request !== mine) return;
            if (!blocks.length) {
                say("No pictures or text in this channel. Try another.", true);
                return;
            }
            pool = blocks;
            source = slug;
            bag = [];
            tabs = [];
            open();
            const back = make("button", "", "Back to the samples");
            back.type = "button";
            back.addEventListener("click", () => {
                pool = SAMPLE;
                source = "";
                bag = [];
                tabs = [];
                open();
                $("channel").value = "";
                note.classList.remove("is-bad");
                note.replaceChildren(...hint);
            });
            say(back);
        } catch (error) {
            if (request !== mine) return;
            const status = error?.message;
            say({ 401: "This channel is private. The extension can open it with your account.", 403: "This channel is private. The extension can open it with your account.", 404: "No such channel. Check the link.", 429: "Are.na is busy. Try again in a minute." }[status] || "Could not reach Are.na. Try again.", true);
        } finally {
            clearTimeout(timeout);
        }
    };
    panel.addEventListener("submit", (event) => {
        event.preventDefault();
        stop();
        load($("channel").value);
    });
    note.addEventListener("click", (event) => {
        const { channel } = event.target.dataset;
        if (!channel) return;
        $("channel").value = channel;
        load(channel);
    });

    /* --- Small demos ------------------------------------------------------- */
    const clock = () => {
        const now = new Date();
        const time = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        document.querySelectorAll("[data-clock]").forEach((node) => { node.textContent = time; });
        return { time, date: now.toLocaleDateString([], { month: "short", day: "numeric" }) };
    };

    const poolGrid = $("pool-grid");
    const thumbs = Object.entries(CHANNELS).flatMap(([slug, blocks], channel) => blocks.map((_, index) => {
        const thumb = make("i");
        thumb.style.setProperty("--n", channel * 4 + index);
        thumb.dataset.slug = slug;
        return thumb;
    }));
    // Mixed, as the pool is: one of each channel in turn.
    poolGrid.append(...[0, 1, 2, 3].flatMap((row) => [0, 1, 2].map((channel) => thumbs[channel * 4 + row])));
    const syncPool = () => {
        const on = new Set([...$("pool").querySelectorAll("input:checked")].map((input) => input.value));
        thumbs.forEach((thumb) => thumb.classList.toggle("is-off", !on.has(thumb.dataset.slug)));
    };
    $("pool").addEventListener("change", syncPool);

    const drawShapes = () => document.querySelectorAll("[data-count]").forEach((button) => {
        button.querySelectorAll("span").forEach((row) => row.remove());
        button.prepend(...shapeOf(Number(button.dataset.count)).map((amount) => {
            const row = make("span");
            row.append(...Array.from({ length: amount }, () => make("i")));
            return row;
        }));
    });
    drawShapes();
    narrow.addEventListener("change", () => {
        drawShapes();
        paint();
    });

    document.querySelectorAll("[data-count]").forEach((button) => button.addEventListener("click", () => {
        stop();
        setCount(Number(button.dataset.count));
        demo.scrollIntoView({ block: "center", behavior: calm ? "instant" : "smooth" });
    }));

    const PARTS = ["Bookmarks", "Clock", "Cache", "Date", "Settings", "None"];
    const slots = [0, 1, 2, 4];
    const syncSlots = () => {
        const { time, date } = clock();
        document.querySelectorAll("[data-slot]").forEach((button, index) => {
            const part = PARTS[slots[index]];
            button.textContent = { Clock: time, Date: date, Cache: "257 blocks", None: "Empty" }[part] || part;
            button.classList.toggle("is-empty-slot", part === "None");
        });
    };
    $("slots").addEventListener("click", (event) => {
        const button = event.target.closest("[data-slot]");
        if (!button) return;
        const index = Number(button.dataset.slot);
        do slots[index] = (slots[index] + 1) % PARTS.length;
        while (PARTS[slots[index]] !== "None" && slots.some((part, other) => other !== index && part === slots[index]));
        syncSlots();
    });

    /* --- Start -------------------------------------------------------------- */
    demo.dataset.bookmarks = "on";
    panel.reset();
    syncPool();
    syncSlots();
    setInterval(syncSlots, 20000);
    open();
    if (!calm) {
        const scene = (amount) => () => {
            count = amount;
            panel.elements.count.value = String(amount);
            open();
        };
        timers = [setTimeout(scene(2), 1500), setTimeout(scene(3), 3200)];
    }
    let width = area.clientWidth;
    let height = area.clientHeight;
    new ResizeObserver(() => {
        if (area.clientWidth === width && area.clientHeight === height) return;
        width = area.clientWidth;
        height = area.clientHeight;
        paint();
    }).observe(area);
})();
