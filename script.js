(function () {
    'use strict';

    const root = document.documentElement;
    const $ = s => document.querySelector(s);
    const space = $('.space'), flash = $('.flash'), page = $('#page');
    const arrival = $('.arrival'), quote = $('#quote');
    const params = new URLSearchParams(location.search);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const saveData = !!(navigator.connection && navigator.connection.saveData);
    const modest = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
    const VIEWS = ['art', 'development', 'business'];
    const STARRY = ['business'];        // views that fly through stars instead of circling the hole

    const FALL = 2.3;           // seconds of falling
    const SPIN = Math.PI * 2;   // how far the view turns on the way in
    const WHITEOUT = true;      // fade to pure white during the approach; false = flash only at the end
    const R0 = 22;              // release height, in Schwarzschild radii
    const R_END = 0.5;          // inside the horizon
    const MIN_PIXELS = 130000;
    const CRUISE = 26;          // star field speed once it settles

    // wait -> orbit -> fall -> stars <-> view
    let sim = null, phase = 'wait', t = 0, clock = 200, speed = 0;
    let pixels = modest ? 420000 : 1250000;
    let last = 0, lastDraw = 0, frozen = false, slow = [], slowTime = 0, strikes = 0, scroll = 0;
    let cam = 0, drawnCam = -1, starry = false, orbited = 0;

    const stars = createStars($('#stars'), modest ? 1300 : 3400);
    stars.resize();

    // Free fall from rest in the camera's own proper time (a cycloid).
    const cycloidTime = h => h + Math.sin(h);
    const H_END = Math.acos(2 * R_END / R0 - 1);
    function fallRadius(k) {
        // Playback eases near the horizon, where most of the change happens.
        const target = (1 - Math.pow(1 - k, 2.5)) * cycloidTime(H_END);
        let lo = 0, hi = H_END;
        for (let i = 0; i < 26; i++) {
            const m = (lo + hi) / 2;
            if (cycloidTime(m) < target) lo = m; else hi = m;
        }
        return R0 / 2 * (1 + Math.cos(lo));
    }
    function orbitView(s) {
        return { r: R0, r0: R0, az: 0.6 + s * 0.03, inc: 0.085, roll: -0.1, shift: [0, 0], focal: 3.2, time: clock, exposure: 0.72, blend: 0.3 };
    }
    function fallView(k) {
        const v = orbitView(orbited);
        v.r = fallRadius(k);
        v.focal = 3.2 * Math.pow(v.r / R0, 0.3);        // the lens widens, so the sky wraps around
        v.roll -= SPIN * Math.pow(k, 1.8);
        v.exposure *= 1 + 4 * Math.pow(k, 4);
        v.blend = 0.55;
        return v;
    }
    // Behind the glass: distant, dim and slow. Scrolling carries the camera around
    // the hole and up, from level with the disk to looking straight down on it.
    function viewView(moving) {
        const tall = innerWidth < innerHeight, up = cam * cam * (3 - 2 * cam);
        return {
            r: 26, r0: 26, az: 0.6 + cam * 2.6 + clock * 0.0015, inc: 0.09 + up * 1.42, roll: -0.2 * (1 - up),
            shift: [tall ? 0 : 0.3 * (1 - up), 0.12 * (1 - up)], focal: 3.4 - 0.7 * up, time: clock, exposure: 0.24 - 0.09 * up, blend: moving ? 0.7 : 0.25
        };
    }
    const measureScroll = () => { scroll = scrollY / Math.max(1, root.scrollHeight - innerHeight); };

    // Watches real frame times and trades detail for smoothness.
    function adapt(gap) {
        slow.push(gap); slowTime += gap;
        if (slow.length < 20 && !(slowTime > 0.5 && slow.length > 3)) return;
        const median = slow.sort((a, b) => a - b)[slow.length >> 1];
        slow = []; slowTime = 0;
        if (median < 0.024) { strikes = 0; return; }
        if (++strikes < 3 && median < 0.09) return;     // ignore a brief hiccup, such as images loading
        strikes = 0;
        if (phase === 'stars' || starry) { stars.thin(); return; }
        if (!sim) return;
        if (pixels < 700000) root.classList.remove('rich');
        if (pixels > MIN_PIXELS) {
            pixels = Math.max(MIN_PIXELS, pixels * Math.max(0.15, Math.min(0.75, 0.016 / median)));
            sim.resize(pixels);
        } else if (median > 0.05) {
            frozen = true;              // too heavy even when small: hold a still frame
            if (phase !== 'view') arrive();
        }
    }

    function frame(now) {
        requestAnimationFrame(frame);
        const gap = (now - last) / 1000 || 0, dt = Math.min(0.25, gap);
        last = now;
        if (sim && sim.lost()) {
            sim = null;
            space.classList.remove('live'); space.classList.add('still');
            if (phase === 'orbit' || phase === 'fall') arrive();
        }
        const busy = phase === 'stars' || (phase === 'view' && starry) ? !still : sim && !frozen;
        if (!busy) return;
        if (gap < 2) adapt(gap);        // longer gaps mean the tab was hidden

        if (phase === 'stars') {
            speed += (CRUISE - speed) * (1 - Math.exp(-dt * 2.6));
            stars.draw(dt, speed);
        } else if (phase === 'orbit') {
            t += dt; clock += dt * 22;
            sim.draw(orbitView(t));
        } else if (phase === 'fall') {
            t += dt; clock += dt * 22;
            const k = Math.min(1, t / FALL);
            sim.draw(fallView(k));
            if (WHITEOUT) flash.style.opacity = Math.pow(Math.min(1, Math.max(0, (k - 0.35) / 0.55)), 2.2);
            if (t >= FALL) arrive();
        } else if (phase === 'view') {
            const was = cam;
            cam += (scroll - cam) * (1 - Math.exp(-dt * 3.5));      // glide after the scroll
            if (starry) {
                const push = Math.abs(cam - was) / Math.max(dt, 0.001);
                // Same flight as the start screen; scrolling adds speed and a turn.
                stars.draw(dt, CRUISE + Math.min(500, push * 700), (cam - was) * 2.2);
                return;
            }
            clock += dt * 0.8;
            // A slow background needs few frames; scrolling gets every one.
            const moving = Math.abs(cam - drawnCam) > 1e-5;
            if (!moving && now - lastDraw < 40) return;
            lastDraw = now; drawnCam = cam;
            sim.draw(viewView(moving));
        }
    }

    function startFall() {
        if (phase !== 'orbit') return;
        phase = 'fall'; orbited = t; t = 0;
        root.classList.add('falling');
        if (!sim) { space.classList.add('plunge'); setTimeout(arrive, 1450); }
    }

    function burst(kind) {
        if (still) return;
        flash.classList.remove('go', 'dip');
        flash.style.opacity = '';
        void flash.offsetWidth;         // restart the animation
        flash.classList.add(kind);
    }

    // Out of the hole: a flash, then the star field at full speed, slowing to a drift.
    function arrive() {
        if (phase === 'stars' || phase === 'view') return;
        burst('go');
        try { sessionStorage.setItem('fell', '1'); } catch (e) { /* private mode */ }
        space.classList.remove('plunge');
        root.classList.remove('intro', 'falling');
        page.inert = false;
        showStars(2200);
    }

    function showStars(from) {
        phase = 'stars'; speed = from; starry = false;
        root.classList.remove('in-view');
        root.classList.add('stars-on');
        stars.draw(0, 0);
        type();
    }

    // The quote types itself. The untyped part is laid out but hidden, so nothing jumps.
    const text = quote.textContent;
    let typing = 0;
    quote.setAttribute('aria-label', text);
    function write(n) {
        quote.innerHTML = '<span aria-hidden="true"></span><i class="caret" aria-hidden="true"></i><span class="rest" aria-hidden="true"></span>';
        quote.firstChild.textContent = text.slice(0, n);
        quote.lastChild.textContent = text.slice(n);
    }
    function type() {
        clearTimeout(typing);
        if (still || arrival.classList.contains('typed')) { write(text.length); arrival.classList.add('typed'); return; }
        let n = 0;
        const step = () => {
            write(n);
            if (n++ < text.length) typing = setTimeout(step, 28 + Math.random() * 34);
            else arrival.classList.add('typed');
        };
        write(0);
        typing = setTimeout(step, 900);
    }
    arrival.addEventListener('click', e => {
        if (e.target.closest('a')) return;
        clearTimeout(typing); write(text.length); arrival.classList.add('typed');
    });

    // Each option is its own view, addressed by the hash so Back and links work.
    function route(first) {
        let id = location.hash.slice(1);
        if (id === 'automation') id = 'development';        // old address
        if (VIEWS.includes(id)) {
            document.querySelectorAll('.chapter').forEach(c => c.classList.toggle('current', c.id === id));
            root.classList.remove('intro', 'falling', 'stars-on');
            space.classList.remove('plunge');
            root.classList.add('in-view');
            page.inert = false;
            clearTimeout(typing);
            root.classList.remove('lock');
            phase = 'view'; drawnCam = -1; cam = 0;
            starry = STARRY.includes(id);
            space.classList.toggle('starry', starry);
            scrollTo({ top: 0, behavior: 'instant' });
            measureScroll();
            if (starry) stars.draw(0, 0);
            else if (sim) sim.draw({ ...viewView(), blend: 1 });
            if (!first) burst('dip');
        } else if (phase === 'view' && id !== 'contact') {
            burst('dip');
            showStars(500);
        }
    }
    addEventListener('hashchange', () => route(false));
    addEventListener('click', e => {
        const a = e.target.closest && e.target.closest('a[href="#contact"]');
        if (!a) return;
        e.preventDefault();             // keep the current view's address
        $('#contact').scrollIntoView();
    });

    // The hole waits for a click, a tap, Enter or Space.
    const nudge = e => {
        if (phase !== 'orbit' || (e.target.closest && e.target.closest('#skip'))) return;
        if (e.type === 'keydown' && ![' ', 'Enter'].includes(e.key)) return;
        startFall();
    };
    addEventListener('click', nudge);
    addEventListener('keydown', e => { if (e.key === 'Escape') arrive(); else nudge(e); });
    $('#skip').addEventListener('click', arrive);

    addEventListener('scroll', measureScroll, { passive: true });
    addEventListener('resize', () => {
        measureScroll(); drawnCam = -1;
        stars.resize();
        if (phase === 'stars' || starry) stars.draw(0, 0);
        if (sim) { sim.resize(pixels); if (phase === 'view') sim.draw({ ...viewView(), blend: 1 }); }
    });

    const wantsIntro = root.classList.contains('intro');
    if (!modest) root.classList.add('rich');
    write(0);
    if (wantsIntro) page.inert = true;
    else { route(true); if (phase !== 'view') { phase = 'wait'; showStars(500); } }

    (async () => {
        if (!saveData && !params.has('still')) {
            try { sim = await createSingularity($('#hole'), { force: params.has('force') }); }
            catch (e) { console.warn(e); }
        }
        if (sim) {
            sim.resize(pixels);
            if (still) frozen = true;
            if (phase === 'wait') { phase = 'orbit'; sim.draw(orbitView(0)); }
            else sim.draw({ ...viewView(), blend: 1 });
            space.classList.add('live');
        } else {
            root.classList.remove('rich');
            space.classList.add('still');
            stars.thin();
            if (phase === 'stars' || starry) stars.draw(0, 0);
            if (phase === 'wait') phase = 'orbit';
        }
        slow = []; slowTime = 0;
    })();
    last = performance.now();
    requestAnimationFrame(frame);

    // Artwork viewer
    const viewer = $('#viewer'), big = viewer.querySelector('img'), label = viewer.querySelector('p');
    let set = [], at = 0;
    const show = i => {
        at = (i + set.length) % set.length;
        const alt = set[at].querySelector('img').alt;
        big.src = ''; big.src = set[at].href; big.alt = alt; label.textContent = alt;
    };
    document.querySelectorAll('.gallery, .shots').forEach(g => g.addEventListener('click', e => {
        const a = e.target.closest('a');
        if (!a || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        set = [...g.querySelectorAll('a')];
        show(set.indexOf(a));
        viewer.showModal();
        viewer.append($('.lens'), $('.sight'));     // the dialog covers everything outside it
    }));
    viewer.addEventListener('click', e => {
        if (e.target.dataset.go) show(at + Number(e.target.dataset.go));
        else if ('close' in e.target.dataset || e.target === big) viewer.close();
    });
    viewer.addEventListener('close', () => document.body.append($('.lens'), $('.sight')));
    viewer.addEventListener('keydown', e => {
        if (e.key === 'ArrowRight') show(at + 1);
        if (e.key === 'ArrowLeft') show(at - 1);
    });

    // Portfolio tabs
    const tabs = [...document.querySelectorAll('[role=tab]')];
    const pick = (tab, focus) => {
        tabs.forEach(x => {
            const on = x === tab, pane = document.getElementById(x.getAttribute('aria-controls'));
            x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1;
            pane.hidden = !on;
            if (on) pane.scrollTop = 0;
        });
        if (focus) tab.focus();
    };
    tabs.forEach((tab, i) => {
        tab.addEventListener('click', () => pick(tab));
        tab.addEventListener('keydown', e => {
            const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
            if (to === undefined) return;
            e.preventDefault();
            pick(tabs[(to + tabs.length) % tabs.length], true);
        });
    });
    pick(tabs[0]);

    // Skill strips: repeat the list until it is wider than the screen, then double it.
    if (!still) document.querySelectorAll('.marquee').forEach(m => {
        const ul = m.firstElementChild, items = ul.innerHTML, n = ul.children.length;
        while (ul.children.length < 16) ul.insertAdjacentHTML('beforeend', items);
        [...ul.children].slice(n).forEach(li => li.setAttribute('aria-hidden', 'true'));
        const copy = ul.cloneNode(true);
        copy.setAttribute('aria-hidden', 'true');
        m.append(copy);
        m.style.setProperty('--t', ul.textContent.length * 0.22 + 's');
        m.classList.add('on');
    });

    // Custom cursor, for a mouse only
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
        const parts = [$('.lens'), $('.sight')];
        addEventListener('pointermove', e => {
            if (e.pointerType !== 'mouse') return;
            for (const p of parts) { p.style.setProperty('--x', e.clientX + 'px'); p.style.setProperty('--y', e.clientY + 'px'); }
            root.classList.add('aim');
        }, { passive: true });
        // Fires on scroll and view changes too, not just when the mouse moves.
        addEventListener('pointerover', e => {
            const hit = e.target.closest && e.target.closest('a, button');
            root.classList.toggle('lock', !!hit);
        }, { passive: true });
        addEventListener('pointerdown', e => root.classList.toggle('press', e.pointerType === 'mouse'), { passive: true });
        for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => root.classList.remove('press'), { passive: true });
        document.documentElement.addEventListener('pointerleave', () => root.classList.remove('aim', 'lock', 'press'));
    }
})();
