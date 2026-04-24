// ==========================================
// FIREWALL DEFENDER - Game Engine
// ==========================================

// --- CONFIG ---
const TOWER_TYPES = {
    firewall: { name:'Firewall', cost:100, range:110, fireRate:1200, damage:25, color:'#00e5ff', icon:'🧱',
        desc:'กรองทราฟฟิกตาม IP/Port' },
    ips: { name:'IPS', cost:150, range:160, fireRate:600, damage:12, color:'#ffd60a', icon:'👁️',
        desc:'Deep Packet Inspection' },
    proxy: { name:'Proxy', cost:200, range:140, fireRate:900, damage:8, color:'#bf5af2', icon:'🔄',
        desc:'ชะลอ + กรอง URL', slow:0.4 }
};

const PACKET_TYPES = {
    safe:       { type:'safe',    speed:55, hp:1,  reward:10, color:'#39ff14', label:'DATA' },
    worm:       { type:'malware', speed:35, hp:50, reward:15, color:'#ff2d55', label:'WORM' },
    trojan:     { type:'malware', speed:80, hp:20, reward:20, color:'#ff2d55', label:'TROJAN' },
    ransomware: { type:'malware', speed:25, hp:80, reward:30, color:'#ff6600', label:'RANSOM' }
};

const WAVES = [
    { count:8,  interval:2200, types:['safe','worm','safe','safe','worm'] },
    { count:12, interval:1800, types:['safe','trojan','worm','safe','trojan'] },
    { count:14, interval:1500, types:['worm','trojan','safe','worm','trojan','safe'] },
    { count:16, interval:1200, types:['trojan','worm','ransomware','safe','trojan'] },
    { count:20, interval:1000, types:['ransomware','trojan','worm','worm','trojan','ransomware'] }
];

// --- STATE ---
let canvas, ctx, bgCanvas, bgCtx;
let animId, lastTime=0;
let state = { hp:100, credits:300, score:0, wave:1, playing:false, over:false, kills:0, passed:0 };
let packets=[], towers=[], projectiles=[], particles=[], bgParticles=[];
let waypoints=[], towerSlots=[];
let selectedType=null, waveIndex=0, spawnTimer=0, spawned=0;
let gameSpeed=1; // 1 = normal, 2 = fast

// --- DOM ---
const $ = id => document.getElementById(id);
const screens = {};
const hud = {};

function cacheDom() {
    screens.welcome = $('welcome-screen');
    screens.game    = $('game-screen');
    screens.result  = $('result-screen');
    hud.hp      = $('hud-hp');
    hud.credits = $('hud-credits');
    hud.wave    = $('hud-wave');
    hud.score   = $('hud-score');
    hud.hpBar   = $('hp-bar');
}

// --- INIT ---
function init() {
    cacheDom();
    canvas = $('game-canvas');
    ctx = canvas.getContext('2d');
    bgCanvas = $('bg-canvas');
    bgCtx = bgCanvas.getContext('2d');

    initBgParticles();
    animateBg();

    $('btn-start').onclick = startGame;
    $('btn-restart').onclick = startGame;
    $('btn-home').onclick = () => switchScreen('welcome');
    $('btn-exit-game').onclick = () => { state.playing=false; switchScreen('welcome'); };

    // Speed toggle
    $('btn-speed').onclick = () => {
        gameSpeed = gameSpeed===1 ? 2 : 1;
        const btn = $('btn-speed');
        btn.textContent = gameSpeed===2 ? '▶▶ x2' : '▶ x1';
        btn.classList.toggle('active', gameSpeed===2);
    };

    document.querySelectorAll('.tower-card').forEach(c => {
        c.addEventListener('click', () => selectTower(c.dataset.type));
        c.addEventListener('touchstart', e => { e.preventDefault(); selectTower(c.dataset.type); }, {passive:false});
    });

    canvas.addEventListener('click', onCanvasClick);
    canvas.addEventListener('touchstart', onCanvasTap, {passive:false});
    window.addEventListener('resize', () => { resizeBg(); if(state.playing) resizeGame(); });
    resizeBg();
}

// --- BG PARTICLES ---
function resizeBg() {
    bgCanvas.width = window.innerWidth;
    bgCanvas.height = window.innerHeight;
}
function initBgParticles() {
    bgParticles = [];
    for(let i=0;i<60;i++) {
        bgParticles.push({
            x: Math.random()*window.innerWidth,
            y: Math.random()*window.innerHeight,
            r: Math.random()*1.5+0.5,
            dx: (Math.random()-0.5)*0.3,
            dy: (Math.random()-0.5)*0.3,
            a: Math.random()*0.4+0.1
        });
    }
}
function animateBg() {
    bgCtx.clearRect(0,0,bgCanvas.width,bgCanvas.height);
    bgParticles.forEach(p => {
        p.x += p.dx; p.y += p.dy;
        if(p.x<0) p.x=bgCanvas.width; if(p.x>bgCanvas.width) p.x=0;
        if(p.y<0) p.y=bgCanvas.height; if(p.y>bgCanvas.height) p.y=0;
        bgCtx.fillStyle = `rgba(0,229,255,${p.a})`;
        bgCtx.beginPath(); bgCtx.arc(p.x,p.y,p.r,0,Math.PI*2); bgCtx.fill();
    });
    requestAnimationFrame(animateBg);
}

// --- SCREEN ---
function switchScreen(id) {
    Object.values(screens).forEach(s => s.classList.remove('active'));
    screens[id].classList.add('active');
}

// --- GAME START ---
function startGame() {
    switchScreen('game');
    resetState();
    resizeGame();
    state.playing = true;
    lastTime = performance.now();
    showWaveAnnounce(1);
    animId = requestAnimationFrame(gameLoop);
}

function resetState() {
    state = { hp:100, credits:300, score:0, wave:1, playing:false, over:false, kills:0, passed:0 };
    waveIndex=0; spawnTimer=2000; spawned=0;
    gameSpeed=1;
    const speedBtn = $('btn-speed');
    if(speedBtn) { speedBtn.textContent='▶ x1'; speedBtn.classList.remove('active'); }
    packets=[]; towers=[]; projectiles=[]; particles=[];
    selectedType=null;
    updateHUD(); updateToolbar();
}

function resizeGame() {
    const area = $('game-area');
    canvas.width = area.clientWidth;
    canvas.height = area.clientHeight;
    calcPath(); calcSlots();
}

// --- PATH (S-shape) ---
function calcPath() {
    const w=canvas.width, h=canvas.height;
    waypoints = [
        {x:-30, y:h*0.15},
        {x:w*0.85, y:h*0.15},
        {x:w*0.85, y:h*0.5},
        {x:w*0.15, y:h*0.5},
        {x:w*0.15, y:h*0.85},
        {x:w+30, y:h*0.85}
    ];
}

// --- TOWER SLOTS ---
function calcSlots() {
    const w=canvas.width, h=canvas.height;
    towerSlots = [
        {x:w*0.3, y:h*0.28, s:36, occ:false},
        {x:w*0.55,y:h*0.28, s:36, occ:false},
        {x:w*0.7, y:h*0.33, s:36, occ:false},
        {x:w*0.7, y:h*0.62, s:36, occ:false},
        {x:w*0.5, y:h*0.62, s:36, occ:false},
        {x:w*0.3, y:h*0.62, s:36, occ:false},
        {x:w*0.4, y:h*0.75, s:36, occ:false},
        {x:w*0.6, y:h*0.75, s:36, occ:false}
    ];
    // Preserve existing towers
    towers.forEach(t => {
        const slot = towerSlots.find(s => Math.hypot(s.x-t.x, s.y-t.y)<50);
        if(slot) { slot.occ=true; t.x=slot.x; t.y=slot.y; }
    });
}

// --- HUD ---
function updateHUD() {
    hud.hp.textContent = state.hp;
    hud.credits.textContent = state.credits;
    hud.wave.textContent = `${state.wave}/${WAVES.length}`;
    hud.score.textContent = state.score;
    if(hud.hpBar) hud.hpBar.style.width = state.hp+'%';
    if(state.hp<=30 && hud.hpBar) hud.hpBar.style.background='linear-gradient(90deg,#ff2d55,#ff6600)';
    else if(hud.hpBar) hud.hpBar.style.background='linear-gradient(90deg,#39ff14,#7fff00)';
}

function updateToolbar() {
    document.querySelectorAll('.tower-card').forEach(c => {
        const t = c.dataset.type;
        const cost = TOWER_TYPES[t].cost;
        c.classList.toggle('disabled', state.credits < cost);
        c.classList.toggle('selected', selectedType === t);
    });
    // Info popup
    const popup = $('tower-info-popup');
    if(selectedType && popup) {
        const cfg = TOWER_TYPES[selectedType];
        $('popup-name').textContent = cfg.name;
        $('popup-desc').textContent = cfg.desc;
        $('popup-dmg').textContent = cfg.damage;
        $('popup-rate').textContent = (cfg.fireRate/1000).toFixed(1)+'s';
        $('popup-range').textContent = cfg.range;
        popup.classList.remove('hidden');
    } else if(popup) {
        popup.classList.add('hidden');
    }
}

function selectTower(type) {
    if(state.credits < TOWER_TYPES[type].cost) return;
    selectedType = selectedType===type ? null : type;
    updateToolbar();
}

// --- WAVE ANNOUNCE ---
function showWaveAnnounce(num) {
    const el = $('wave-announce');
    const txt = $('wave-announce-text');
    const desc = $('wave-announce-desc');
    txt.textContent = `🌊 WAVE ${num}`;
    const descs = ['วอร์มเริ่มบุก!','โทรจันเข้ามาแล้ว!','ระวังการโจมตีผสม!','แรนซัมแวร์ปรากฏตัว!','คลื่นสุดท้าย! สู้ให้ถึงที่สุด!'];
    desc.textContent = descs[num-1] || 'เตรียมพร้อม!';
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 2000);
}

// --- CANVAS INTERACTION ---
function getCanvasPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function onCanvasClick(e) {
    if(!state.playing || state.over) return;
    tryPlaceTower(getCanvasPos(e));
}

function onCanvasTap(e) {
    if(!state.playing || state.over) return;
    e.preventDefault();
    const touch = e.touches[0];
    tryPlaceTower(getCanvasPos(touch));
}

function tryPlaceTower(pos) {
    if(!selectedType) return;
    for(let slot of towerSlots) {
        if(slot.occ) continue;
        if(Math.hypot(pos.x-slot.x, pos.y-slot.y) < slot.s) {
            const cfg = TOWER_TYPES[selectedType];
            if(state.credits < cfg.cost) return;
            state.credits -= cfg.cost;
            towers.push(new Tower(slot.x, slot.y, selectedType, cfg));
            slot.occ = true;
            spawnParticles(slot.x, slot.y, cfg.color, 12);
            selectedType = null;
            updateHUD(); updateToolbar();
            return;
        }
    }
}

// --- CLASSES ---
class Tower {
    constructor(x,y,type,cfg) {
        this.x=x; this.y=y; this.type=type;
        this.range=cfg.range; this.fireRate=cfg.fireRate;
        this.damage=cfg.damage; this.color=cfg.color;
        this.icon=cfg.icon; this.slow=cfg.slow||0;
        this.lastFired=0; this.target=null; this.angle=0;
    }
    update() {
        this.target=null;
        let minD=this.range;
        for(let p of packets) {
            if(p.type==='safe'||p.hp<=0) continue;
            const d=Math.hypot(p.x-this.x, p.y-this.y);
            if(d<minD) { minD=d; this.target=p; }
        }
        if(this.target) {
            this.angle=Math.atan2(this.target.y-this.y, this.target.x-this.x);
            if(performance.now()-this.lastFired > this.fireRate) {
                this.fire(); this.lastFired=performance.now();
            }
        }
    }
    fire() {
        projectiles.push(new Projectile(this.x,this.y,this.target,this.damage,this.color,this.slow));
    }
    draw(c) {
        // Range
        c.strokeStyle=`rgba(${hexRgb(this.color)},0.08)`;
        c.lineWidth=1;
        c.beginPath(); c.arc(this.x,this.y,this.range,0,Math.PI*2); c.stroke();
        // Base
        c.fillStyle='#181830'; c.strokeStyle=this.color; c.lineWidth=2;
        c.beginPath(); c.arc(this.x,this.y,22,0,Math.PI*2); c.fill(); c.stroke();
        // Barrel
        c.save(); c.translate(this.x,this.y); c.rotate(this.angle);
        c.strokeStyle=this.color; c.lineWidth=3;
        c.beginPath(); c.moveTo(10,0); c.lineTo(26,0); c.stroke();
        c.restore();
        // Icon
        c.font='18px Arial'; c.textAlign='center'; c.textBaseline='middle';
        c.fillText(this.icon, this.x, this.y);
    }
}

class Packet {
    constructor(cfg) {
        this.x=waypoints[0].x; this.y=waypoints[0].y;
        this.wi=1; this.type=cfg.type; this.speed=cfg.speed;
        this.baseSpeed=cfg.speed; this.hp=cfg.hp; this.maxHp=cfg.hp;
        this.reward=cfg.reward; this.color=cfg.color; this.label=cfg.label;
        this.size=14; this.slowTimer=0;
    }
    update(dt) {
        if(this.slowTimer>0) { this.slowTimer-=dt; this.speed=this.baseSpeed*0.4; }
        else { this.speed=this.baseSpeed; }
        if(this.wi>=waypoints.length) return;
        const t=waypoints[this.wi];
        const dx=t.x-this.x, dy=t.y-this.y, d=Math.hypot(dx,dy);
        if(d<5) {
            this.wi++;
            if(this.wi>=waypoints.length) this.reachEnd();
        } else {
            const m=this.speed*dt/1000;
            this.x+=dx/d*m; this.y+=dy/d*m;
        }
    }
    reachEnd() {
        this.hp=0;
        if(this.type==='safe') {
            state.score+=this.reward; state.passed++;
            spawnParticles(this.x,this.y,'#39ff14',6);
        } else {
            state.hp=Math.max(0,state.hp-15);
            spawnParticles(this.x,this.y,'#ff2d55',20);
            shakeCanvas();
            if(state.hp<=0) endGame(false);
        }
        updateHUD();
    }
    takeDamage(amt, slowAmt) {
        this.hp-=amt;
        if(slowAmt>0) this.slowTimer=2000;
        if(this.hp<=0) {
            state.credits+=this.reward; state.score+=5; state.kills++;
            spawnParticles(this.x,this.y,this.color,15);
            updateHUD(); updateToolbar();
        }
    }
    draw(c) {
        c.save();
        c.shadowColor=this.color; c.shadowBlur=12;
        c.fillStyle=this.color;
        c.fillRect(this.x-this.size/2, this.y-this.size/2, this.size, this.size);
        c.shadowBlur=0;
        if(this.type==='malware') {
            const pct=this.hp/this.maxHp;
            c.fillStyle='#333'; c.fillRect(this.x-12,this.y-14,24,4);
            c.fillStyle=pct>0.5?'#39ff14':'#ff2d55';
            c.fillRect(this.x-12,this.y-14,24*pct,4);
        }
        c.fillStyle='#fff'; c.font='9px Orbitron'; c.textAlign='center';
        c.fillText(this.label, this.x, this.y+22);
        if(this.slowTimer>0) { c.fillStyle='#bf5af2'; c.fillText('SLOW',this.x,this.y-20); }
        c.restore();
    }
}

class Projectile {
    constructor(x,y,target,dmg,color,slow) {
        this.x=x;this.y=y;this.target=target;this.dmg=dmg;this.color=color;this.slow=slow||0;
        this.speed=350;this.active=true;
    }
    update(dt) {
        if(!this.target||this.target.hp<=0){this.active=false;return;}
        const dx=this.target.x-this.x,dy=this.target.y-this.y,d=Math.hypot(dx,dy);
        if(d<10){this.target.takeDamage(this.dmg,this.slow);this.active=false;spawnParticles(this.x,this.y,this.color,3);}
        else{const m=this.speed*dt/1000;this.x+=dx/d*m;this.y+=dy/d*m;}
    }
    draw(c) {
        c.fillStyle=this.color;c.shadowColor=this.color;c.shadowBlur=6;
        c.beginPath();c.arc(this.x,this.y,3,0,Math.PI*2);c.fill();c.shadowBlur=0;
    }
}

// --- PARTICLES ---
class Particle {
    constructor(x,y,color) {
        this.x=x;this.y=y;this.color=color;
        this.vx=(Math.random()-0.5)*120;this.vy=(Math.random()-0.5)*120;
        this.life=1;this.decay=Math.random()*0.025+0.015;
    }
    update(dt){this.x+=this.vx*dt/1000;this.y+=this.vy*dt/1000;this.life-=this.decay;}
    draw(c){c.globalAlpha=Math.max(0,this.life);c.fillStyle=this.color;
        c.beginPath();c.arc(this.x,this.y,2,0,Math.PI*2);c.fill();c.globalAlpha=1;}
}
function spawnParticles(x,y,color,n){for(let i=0;i<n;i++)particles.push(new Particle(x,y,color));}

function shakeCanvas(){
    canvas.style.transform=`translate(${(Math.random()-0.5)*8}px,${(Math.random()-0.5)*8}px)`;
    setTimeout(()=>canvas.style.transform='none',120);
}

function hexRgb(hex){
    const r=/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return r?`${parseInt(r[1],16)},${parseInt(r[2],16)},${parseInt(r[3],16)}`:'255,255,255';
}

// --- END GAME ---
function endGame(victory) {
    state.playing=false; state.over=true;
    setTimeout(()=>{
        $('result-icon').textContent = victory?'🏆':'💥';
        $('result-title').textContent = victory?'MISSION COMPLETED!':'SYSTEM COMPROMISED!';
        $('result-title').style.color = victory?'var(--green)':'var(--red)';
        $('result-subtitle').textContent = victory?'คุณปกป้องเครือข่ายได้สำเร็จ!':'เซิร์ฟเวอร์ถูกมัลแวร์ยึดครอง...';
        $('final-score').textContent = state.score;
        $('final-hp').textContent = state.hp;
        $('final-kills').textContent = state.kills;
        $('final-passed').textContent = state.passed;
        switchScreen('result');
    }, 800);
}

// --- GAME LOOP ---
function gameLoop(ts) {
    if(!state.playing) return;
    const rawDt=Math.min(ts-lastTime,100); lastTime=ts;
    const dt=rawDt*gameSpeed; // Apply speed multiplier
    update(dt); draw();
    if(state.playing) animId=requestAnimationFrame(gameLoop);
}

function update(dt) {
    if(state.over) return;
    // Spawn
    const w=WAVES[waveIndex];
    if(w) {
        spawnTimer-=dt;
        if(spawnTimer<=0 && spawned<w.count) {
            const key=w.types[spawned%w.types.length];
            packets.push(new Packet(PACKET_TYPES[key]));
            spawned++; spawnTimer=w.interval;
        }
        if(spawned>=w.count && packets.length===0) {
            waveIndex++; state.wave=Math.min(waveIndex+1,WAVES.length);
            spawned=0; spawnTimer=800; // Short gap - enemies keep coming
            updateHUD();
            if(waveIndex>=WAVES.length) endGame(true);
            else showWaveAnnounce(waveIndex+1);
        }
    }
    towers.forEach(t=>t.update());
    packets.forEach(p=>p.update(dt));
    projectiles.forEach(p=>p.update(dt));
    particles.forEach(p=>p.update(dt));
    packets=packets.filter(p=>p.hp>0);
    projectiles=projectiles.filter(p=>p.active);
    particles=particles.filter(p=>p.life>0);
}

function draw() {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    drawPath();
    drawLabels();
    drawSlots();
    if(selectedType) drawBuildHint();
    towers.forEach(t=>t.draw(ctx));
    packets.forEach(p=>p.draw(ctx));
    projectiles.forEach(p=>p.draw(ctx));
    particles.forEach(p=>p.draw(ctx));
}

function drawPath() {
    if(!waypoints.length) return;
    ctx.strokeStyle='rgba(0,229,255,0.15)'; ctx.lineWidth=34;
    ctx.lineCap='round'; ctx.lineJoin='round';
    ctx.beginPath(); ctx.moveTo(waypoints[0].x,waypoints[0].y);
    for(let i=1;i<waypoints.length;i++) ctx.lineTo(waypoints[i].x,waypoints[i].y);
    ctx.stroke();
    // Center dashed line
    ctx.strokeStyle='rgba(0,229,255,0.35)'; ctx.lineWidth=2;
    ctx.setLineDash([8,12]); ctx.stroke(); ctx.setLineDash([]);
}

function drawLabels() {
    // Start label (Internet)
    ctx.fillStyle='rgba(255,45,85,0.8)'; ctx.font='bold 12px Orbitron'; ctx.textAlign='left';
    ctx.fillText('🌐 INTERNET', 10, waypoints[0].y-20);
    // End label (Server)
    ctx.fillStyle='rgba(57,255,20,0.8)'; ctx.textAlign='right';
    ctx.fillText('🖥️ SERVER', canvas.width-10, waypoints[waypoints.length-1].y-20);
}

function drawSlots() {
    towerSlots.forEach(s => {
        if(s.occ) return;
        const hl = selectedType;
        ctx.strokeStyle = hl ? 'rgba(57,255,20,0.5)' : 'rgba(255,255,255,0.15)';
        ctx.fillStyle   = hl ? 'rgba(57,255,20,0.08)' : 'rgba(255,255,255,0.03)';
        ctx.lineWidth=2;
        ctx.fillRect(s.x-s.s/2,s.y-s.s/2,s.s,s.s);
        ctx.strokeRect(s.x-s.s/2,s.y-s.s/2,s.s,s.s);
        if(hl) {
            ctx.strokeStyle='rgba(57,255,20,0.3)';
            ctx.beginPath();ctx.moveTo(s.x-8,s.y);ctx.lineTo(s.x+8,s.y);
            ctx.moveTo(s.x,s.y-8);ctx.lineTo(s.x,s.y+8);ctx.stroke();
        }
    });
}

function drawBuildHint() {
    ctx.fillStyle='rgba(255,255,255,0.7)';ctx.font='13px Kanit';ctx.textAlign='center';
    ctx.fillText('👆 แตะ/คลิกที่ช่องสี่เหลี่ยมเพื่อวางอุปกรณ์',canvas.width/2,24);
}

// --- START ---
init();
