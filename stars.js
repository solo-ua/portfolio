/* Flying through a star field. Plain 2D canvas, so it also runs without WebGL. */
window.createStars = function (canvas, count) {
    'use strict';
    const ctx = canvas.getContext('2d', { alpha: false });
    const DEPTH = 1000;
    const TINTS = ['255,246,228', '255,234,228', '228,236,255', '240,234,255', '230,246,242', '255,250,244'];
    const SHADES = ['rgba(255,255,255,.26)', 'rgba(240,243,255,.46)', 'rgba(245,247,255,.74)', '#fff'];
    const rand = (a, b) => a + Math.random() * (b - a);
    let W = 0, H = 0, S = 0, k = 1, sharp = 2;

    // u and v are screen positions from -1 to 1, so every star starts out visible.
    const place = (s, z, u = rand(-1, 1), v = rand(-1, 1)) => {
        s.x = u * z * innerWidth / Math.max(innerWidth, innerHeight) / 1.1;
        s.y = v * z * innerHeight / Math.max(innerWidth, innerHeight) / 1.1;
        s.z = z; s.age = 0;
        return s;
    };
    let dust = Array.from({ length: count }, () => { const s = place({ m: Math.random() }, DEPTH * Math.cbrt(rand(0.001, 1))); s.age = 1; return s; });
    // A few bright stars as a telescope sees them: a small soft core, hair-thin
    // diffraction spikes, faint rays and a barely visible halo.
    const suns = TINTS.map((tint, i) => {
        const N = 512, C = N / 2;
        const g = document.createElement('canvas'); g.width = g.height = N;
        const c = g.getContext('2d');
        c.globalCompositeOperation = 'lighter';
        // A radial glow, squeezed to any width and height.
        const glow = (rx, ry, stops) => {
            const f = c.createRadialGradient(0, 0, 0, 0, 0, 1);
            stops.forEach(([at, rgb, a]) => f.addColorStop(at, `rgba(${rgb},${a})`));
            c.save(); c.translate(C, C); c.scale(rx, ry);
            c.fillStyle = f; c.fillRect(-1, -1, 2, 2); c.restore();
        };
        const white = '255,255,255';
        glow(120, 120, [[0, tint, 0.1], [0.45, '150,170,215', 0.045], [0.72, '130,160,205', 0.035], [1, '130,160,205', 0]]);
        glow(62, 62, [[0, tint, 0.5], [0.25, tint, 0.17], [0.6, tint, 0.04], [1, tint, 0]]);
        for (let n = 0; n < 44; n++) {
            const angle = rand(0, Math.PI * 2), r = rand(28, 84);
            const f = c.createRadialGradient(C, C, 0, C, C, r);
            f.addColorStop(0, `rgba(${tint},.3)`); f.addColorStop(1, `rgba(${tint},0)`);
            c.strokeStyle = f; c.lineWidth = rand(0.5, 1.1);
            c.beginPath(); c.moveTo(C, C); c.lineTo(C + Math.cos(angle) * r, C + Math.sin(angle) * r); c.stroke();
        }
        const spike = [[0, white, 1], [0.22, white, 0.62], [0.5, tint, 0.24], [0.75, tint, 0.08], [1, tint, 0]];
        const haze = [[0, tint, 0.3], [0.4, tint, 0.1], [1, tint, 0]];
        glow(250, 2.4, spike); glow(2.4, 250, spike);
        glow(170, 7, haze); glow(7, 170, haze);
        glow(17, 17, [[0, white, 1], [0.35, white, 0.9], [0.65, tint, 0.3], [1, tint, 0]]);
        const spots = [[-0.75, -0.45], [0.4, -0.35], [0.9, -0.75], [-0.55, 0.55], [0.82, 0.72], [-0.2, -0.8]];
        const s = place({ g, beat: i * 1.7 }, 420 + 90 * i, ...spots[i]); s.age = 1;
        return s;
    });

    return {
        resize() {
            k = Math.min(devicePixelRatio || 1, sharp);
            W = canvas.width = Math.round(innerWidth * k); H = canvas.height = Math.round(innerHeight * k);
            S = Math.max(W, H) * 0.55;
        },
        thin() {
            if (sharp > 1) { sharp = 1; this.resize(); }
            if (dust.length > 500) dust = dust.slice(0, dust.length >> 1);
        },
        /* speed: depth units per second. turn: radians to rotate this frame. */
        draw(dt, speed, turn = 0) {
            const ct = Math.cos(turn), st = Math.sin(turn);
            const spin = s => { const x = s.x; s.x = x * ct - s.y * st; s.y = x * st + s.y * ct; };
            const dz = speed * dt, streak = Math.max(0, speed - 60) * 0.022;
            ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
            const points = SHADES.map(() => new Path2D()), lines = SHADES.map(() => new Path2D());
            for (const s of dust) {
                s.z -= dz; s.age += dt;
                if (turn) spin(s);
                let p = S / s.z, x = W / 2 + s.x * p, y = H / 2 + s.y * p;
                if (s.z < 1 || x < -40 || x > W + 40 || y < -40 || y > H + 40) {
                    place(s, DEPTH * Math.cbrt(rand(0.05, 1)));
                    p = S / s.z; x = W / 2 + s.x * p; y = H / 2 + s.y * p;
                }
                const near = 1 - s.z / DEPTH, b = Math.min(3, (near * 1.1 + s.m * s.m * s.m * 2.6) * Math.min(1, s.age * 2) + 0.35 | 0);
                const size = Math.max(1, k * (0.5 + near * 0.55 + s.m * 0.35));
                if (streak > 0.5) {
                    const q = S / (s.z + streak);
                    lines[b].moveTo(x, y); lines[b].lineTo(W / 2 + s.x * q, H / 2 + s.y * q);
                } else points[b].rect(x - size / 2, y - size / 2, size, size);
            }
            for (let b = 0; b < 4; b++) {
                ctx.fillStyle = ctx.strokeStyle = SHADES[b];
                ctx.lineWidth = k * (0.5 + b * 0.25);
                ctx.fill(points[b]); ctx.stroke(lines[b]);
            }
            ctx.globalCompositeOperation = 'lighter';
            for (const s of suns) {
                s.z -= dz * 0.5; s.age += dt;
                if (turn) spin(s);
                const p = S / s.z, x = W / 2 + s.x * p, y = H / 2 + s.y * p, near = 1 - s.z / DEPTH;
                const r = k * (24 + 40 * near) * Math.min(1, 0.45 + innerWidth / 2200);
                if (s.z < 40 || x < -r || x > W + r || y < -r || y > H + r) {
                    // Off to the edges, clear of the quote.
                    place(s, rand(600, DEPTH), rand(-0.95, 0.95), rand(0.35, 0.9) * (Math.random() < 0.5 ? -1 : 1));
                    continue;
                }
                ctx.globalAlpha = Math.min(1, s.age / 2) * (0.86 + 0.14 * Math.sin(s.age * 1.3 + s.beat));
                ctx.drawImage(s.g, x - r, y - r, r * 2, r * 2);
            }
            ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        }
    };
};
