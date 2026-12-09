/* ==========================================
 * Tanks Vs. Zombie - Maze Game Mode
 * ========================================== */
(function () {
    const MAZE_ID = 'maze';
    const DEFAULT_ROAD_WIDTH = 350;
    const GRID = MAZE_GRID;
    // A cell is blocked when it lies inside a footprint (3 x 3 cells)
    const BLOCK_HALF = TOWER_FOOTPRINT / 2 + GRID / 2;
    const ATTACK_REACH = 40;
    let cachedTanksKey = null;
    // Cells (in pixels) the zombies can still reach while the road is blocked
    let reachableCells = null;
    // Grid cells ("x,y") from which the exit can still be reached while the
    // road is blocked: zombies there are already past the wall.
    let exitReachable = null;
    let cachedBlocker = null;

    function isMaze() {
        return state.selectedMap === MAZE_ID;
    }

    function getMazeRoadWidth() {
        return (MAPS[MAZE_ID] && MAPS[MAZE_ID].roadWidth) || DEFAULT_ROAD_WIDTH;
    }

    function isRoadBlockedCell(px, py) {
        const roadHalf = getMazeRoadWidth() / 2 - 20;
        if (py < CANVAS_H / 2 - roadHalf || py > CANVAS_H / 2 + roadHalf) return true;
        for (const entity of getBlockers()) {
            if (Math.abs(px - entity.x) < BLOCK_HALF && Math.abs(py - entity.y) < BLOCK_HALF) return true;
        }
        return false;
    }

    // Both tanks and buildings block the road, so both can be attacked.
    function getBlockers() {
        return [...state.tanks, ...state.buildings];
    }

    function buildMazePath() {
        const cols = Math.ceil(CANVAS_W / GRID) + 2;
        const rows = Math.ceil(CANVAS_H / GRID);
        const start = { x: 0, y: Math.round((CANVAS_H / 2) / GRID) };
        const end = { x: cols - 1, y: start.y };
        const key = (x, y) => `${x},${y}`;
        const queue = [start];
        let cursor = 0;
        const previous = new Map([[key(start.x, start.y), null]]);

        while (cursor < queue.length) {
            const current = queue[cursor++];
            if (current.x === end.x && current.y === end.y) break;
            for (const [dx, dy] of [[1, 0], [0, -1], [0, 1], [-1, 0]]) {
                const nx = current.x + dx;
                const ny = current.y + dy;
                const k = key(nx, ny);
                if (nx < 0 || nx >= cols || ny < 0 || ny >= rows || previous.has(k)) continue;
                const px = nx * GRID - GRID;
                const py = ny * GRID;
                if (nx !== end.x && isRoadBlockedCell(px, py)) continue;
                previous.set(k, current);
                queue.push({ x: nx, y: ny });
            }
        }

        const endKey = key(end.x, end.y);
        if (!previous.has(endKey)) {
            reachableCells = [...previous.keys()].map(k => {
                const [cx, cy] = k.split(',').map(Number);
                return { x: cx * GRID - GRID, y: cy * GRID };
            });
            exitReachable = floodFrom(end, cols, rows, end.x);
            return null;
        }
        reachableCells = null;
        exitReachable = null;

        const cells = [];
        let cell = end;
        while (cell) {
            cells.push(cell);
            cell = previous.get(key(cell.x, cell.y));
        }
        cells.reverse();

        return [
            { x: -20, y: CANVAS_H / 2 },
            ...cells.map(c => ({ x: c.x * GRID - GRID, y: c.y * GRID })),
            { x: CANVAS_W + 20, y: CANVAS_H / 2 }
        ];
    }

    // All free grid cells connected to `origin`, as a Set of "x,y" keys
    function floodFrom(origin, cols, rows, freeCol) {
        const seen = new Set([`${origin.x},${origin.y}`]);
        const queue = [origin];
        for (let cursor = 0; cursor < queue.length; cursor++) {
            const current = queue[cursor];
            for (const [dx, dy] of [[1, 0], [0, -1], [0, 1], [-1, 0]]) {
                const nx = current.x + dx;
                const ny = current.y + dy;
                const k = `${nx},${ny}`;
                if (nx < 0 || nx >= cols || ny < 0 || ny >= rows || seen.has(k)) continue;
                if (nx !== freeCol && isRoadBlockedCell(nx * GRID - GRID, ny * GRID)) continue;
                seen.add(k);
                queue.push({ x: nx, y: ny });
            }
        }
        return seen;
    }

    // True while the road is blocked for a zombie that is already on the exit
    // side of the wall: it keeps walking to the exit instead of turning back.
    function canReachExit(z) {
        if (!exitReachable) return false;
        // Clamp to the grid: the first and last waypoints lie just outside it
        const cols = Math.ceil(CANVAS_W / GRID) + 2;
        const rows = Math.ceil(CANVAS_H / GRID);
        const cx = Math.max(0, Math.min(cols - 1, Math.round((z.x + GRID) / GRID)));
        const cy = Math.max(0, Math.min(rows - 1, Math.round(z.y / GRID)));
        return exitReachable.has(`${cx},${cy}`);
    }

    // The blocking wall is made of the towers/buildings that touch the area the
    // zombies can still reach. Of those, attack the one furthest along the road
    // (closest to the exit), as described in the mode help text.
    function findBlockingTower() {
        if (cachedBlocker && (state.tanks.includes(cachedBlocker) || state.buildings.includes(cachedBlocker))) {
            return cachedBlocker;
        }
        cachedBlocker = null;
        if (!reachableCells) return null;

        const touchDist = BLOCK_HALF + GRID * 1.5;
        let best = null;
        for (const entity of getBlockers()) {
            if (best && entity.x <= best.x) continue;
            if (reachableCells.some(c => Math.abs(c.x - entity.x) < touchDist && Math.abs(c.y - entity.y) < touchDist)) {
                best = entity;
            }
        }
        cachedBlocker = best;
        return best;
    }

    // Wall HP follows the tower's level. Upgrading a damaged tower raises both
    // its max and current wall HP by the same amount.
    function syncWallHp(tower) {
        const maxHp = 700 + (tower.level || 1) * 260;
        if (tower.mazeWallHp === undefined) {
            tower.mazeMaxWallHp = maxHp;
            tower.mazeWallHp = maxHp;
        } else if (tower.mazeMaxWallHp !== maxHp) {
            tower.mazeWallHp += maxHp - tower.mazeMaxWallHp;
            tower.mazeMaxWallHp = maxHp;
        }
    }

    function attackBlockingTower(dt) {
        const tower = findBlockingTower();
        if (!tower) return;

        // Only zombies that have actually reached the tower can damage it.
        const damage = state.zombies.reduce((sum, z) => {
            if (z.hp <= 0 || canReachExit(z) || Math.hypot(z.x - tower.x, z.y - tower.y) > ATTACK_REACH + z.radius) return sum;
            return sum + (z.type === 'boss' ? 95 : z.type === 'giant' ? 38 : 22);
        }, 0) * dt;
        if (damage <= 0) return;

        syncWallHp(tower);
        tower.mazeWallHp -= damage;
        tower.upgradeFlash = Math.max(tower.upgradeFlash || 0, 0.08);
        if (tower.mazeWallHp <= 0) {
            spawnParticles(tower.x, tower.y, '#f97316', 28, 170);
            state.tanks = state.tanks.filter(t => t !== tower);
            state.buildings = state.buildings.filter(b => b !== tower);
            if (state.selectedTower === tower || state.selectedBuilding === tower) deselectAll();
            if (state.hoverTower === tower) state.hoverTower = null;
            cachedTanksKey = null;
            cachedBlocker = null;
            updateMazePath(true);
            renderShopLists();
            showToast(window.currentLang === 'en' ? 'The zombies destroyed a blocking tower!' : 'Zombierna förstörde ett blockerande torn!');
        }
    }

    // True if a zombie can walk in a straight line from (x0, y0) to (x1, y1)
    // without crossing a tower. The first few pixels are ignored, so a zombie
    // standing where a tower was just placed can still walk out.
    function hasClearLine(x0, y0, x1, y1) {
        const dist = Math.hypot(x1 - x0, y1 - y0);
        const steps = Math.ceil(dist / 6);
        for (let s = 1; s <= steps; s++) {
            const k = s / steps;
            if (k * dist < GRID) continue;
            if (isRoadBlockedCell(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k)) return false;
        }
        return true;
    }

    // Choose where a zombie rejoins a newly computed path. The path can bend
    // backwards (left), so do not assume it only moves right: take the nearest
    // waypoint the zombie can reach in a straight line, then prefer the
    // furthest-along waypoint that is about as close, so it does not step back.
    function pickRejoinIndex(path, z) {
        const candidates = [];
        for (let i = 1; i < path.length; i++) {
            candidates.push({ i, d: Math.hypot(path[i].x - z.x, path[i].y - z.y) });
        }
        candidates.sort((a, b) => a.d - b.d);

        let nearest = null;
        for (const c of candidates) {
            if (hasClearLine(z.x, z.y, path[c.i].x, path[c.i].y)) {
                nearest = c;
                break;
            }
        }
        if (!nearest) return candidates.length ? candidates[0].i : 1;

        let best = nearest.i;
        for (const c of candidates) {
            if (c.d > nearest.d + GRID * 1.5) break;
            if (c.i > best && hasClearLine(z.x, z.y, path[c.i].x, path[c.i].y)) best = c.i;
        }
        return best;
    }

    function updateMazePath(force = false) {
        const map = MAPS[MAZE_ID];
        if (!map) return null;

        const tanksKey = state.tanks.map(t => `${t.x},${t.y}`).join(';') + '|' + state.buildings.map(b => `${b.x},${b.y}`).join(';');
        if (!force && tanksKey === cachedTanksKey) {
            return map.waypoints;
        }
        cachedTanksKey = tanksKey;
        cachedBlocker = null;

        const path = buildMazePath();
        if (path) {
            map.waypoints = path;
            state.mazePathBlocked = false;

            for (const z of state.zombies) {
                z.wpIndex = pickRejoinIndex(path, z);
            }
        } else {
            state.mazePathBlocked = true;
            // Zombies past the wall keep the last open path; let them rejoin
            // it without walking through a tower.
            for (const z of state.zombies) {
                if (canReachExit(z)) z.wpIndex = pickRejoinIndex(map.waypoints, z);
            }
        }
        return path;
    }

    function initMazeMode() {
        const originalUpdate = window.updateGame;
        const originalRender = window.renderGame;

        window.updateGame = function (rawDt) {
            if (isMaze()) {
                const path = updateMazePath();
                const running = state.matchStarted && !state.paused && !state.gameOver && !state.victory;
                if (running && (!path || state.mazePathBlocked)) {
                    attackBlockingTower(rawDt * (state.speedMult || 1));
                }
            }
            return originalUpdate(rawDt);
        };

        window.renderGame = function (timeSec) {
            const result = originalRender(timeSec);
            if (isMaze()) {
                ctx.save();
                for (const tank of getBlockers()) {
                    if (tank.mazeWallHp === undefined) continue;
                    syncWallHp(tank);
                    const maxHp = tank.mazeMaxWallHp || tank.mazeWallHp;
                    ctx.fillStyle = '#111827';
                    ctx.fillRect(tank.x - 24, tank.y - 34, 48, 6);
                    ctx.fillStyle = '#ef4444';
                    ctx.fillRect(tank.x - 24, tank.y - 34, 48 * Math.max(0, tank.mazeWallHp / maxHp), 6);
                    ctx.strokeStyle = '#facc15';
                    ctx.lineWidth = 2;
                    ctx.strokeRect(tank.x - 24, tank.y - 34, 48, 6);
                }
                ctx.restore();
            }
            return result;
        };

        window.TvZMaze = {
            isMaze,
            buildMazePath,
            updateMazePath,
            pickRejoinIndex,
            attackBlockingTower,
            findBlockingTower,
            canReachExit
        };
    }

    initMazeMode();
})();
