const STORAGE_KEY = "rowingLineupBuilder_v1";
const DEFAULT_ORDER = [
  {boat:"8+", name:"1V 8+"}, {boat:"8+", name:"2V 8+"},
  {boat:"4+", name:"1V 4+"}, {boat:"4+", name:"2V 4+"},
  {boat:"8+", name:"3V 8+"}, {boat:"8+", name:"4V 8+"},
  {boat:"4+", name:"3V 4+"}, {boat:"4+", name:"4V 4+"}
];
const BOAT_INFO = {
  "8+": {rowers:8, cox:true, seats:["Bow","2 seat","3 seat","4 seat","5 seat","6 seat","7 seat","Stroke"]},
  "4+": {rowers:4, cox:true, seats:["Bow","2 seat","3 seat","Stroke"]},
  "4-": {rowers:4, cox:false, seats:["Bow","2 seat","3 seat","Stroke"]},
  "2-": {rowers:2, cox:false, seats:["Bow","Stroke"]},
  "2+": {rowers:2, cox:true, seats:["Bow","Stroke"]}
};
let state = loadState();
let currentLineups = [];
let currentSettings = null;
let dragAthleteId = null;
let toastTimer;

function loadState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return {athletes: parsed.athletes || [], saved: parsed.saved || []};
  } catch { return {athletes: [], saved: []}; }
}
function persist() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
function uid() { return "a" + Date.now().toString(36) + Math.random().toString(36).slice(2,7); }
function $(id) { return document.getElementById(id); }
function showToast(message) {
  const el = $("toast"); el.textContent = message; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function switchTab(tab) {
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === tab + "Panel"));
  if (tab === "editor") renderEditor();
}
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => switchTab(b.dataset.tab)));

function parseTime(value) {
  if (!value || !String(value).trim()) return null;
  const parts = String(value).trim().split(":");
  if (parts.length === 1) {
    const n = Number(parts[0]); return Number.isFinite(n) && n > 0 ? n : null;
  }
  if (parts.length === 2) {
    const n = Number(parts[0]) * 60 + Number(parts[1]); return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}
function formatTime(seconds) {
  if (seconds == null) return "—";
  const m = Math.floor(seconds / 60), s = (seconds % 60).toFixed(1).padStart(4,"0");
  return `${m}:${s}`;
}
function athleteScoreParts(athletes, weights) {
  const fields = ["watts","tech","twoK","fiveK","efficiency"];
  const ranges = {};
  for (const field of fields) {
    const vals = athletes.map(a => field === "twoK" || field === "fiveK" ? parseTime(a[field]) : Number(a[field]))
      .filter(v => v != null && Number.isFinite(v));
    ranges[field] = {min: vals.length ? Math.min(...vals) : 0, max: vals.length ? Math.max(...vals) : 0};
  }
  const rawWeights = {watts:weights.watts, tech:weights.tech, twoK:weights.twoK, fiveK:weights.fiveK, efficiency:weights.efficiency};
  const total = Object.values(rawWeights).reduce((a,b)=>a+b,0) || 1;
  const normalized = Object.fromEntries(Object.entries(rawWeights).map(([k,v])=>[k,v/total]));
  return athlete => {
    let score = 0, used = 0;
    for (const field of fields) {
      const value = field === "twoK" || field === "fiveK" ? parseTime(athlete[field]) : Number(athlete[field]);
      const range = ranges[field], weight = normalized[field];
      if (value == null || !Number.isFinite(value) || weight === 0 || range.max === range.min) continue;
      // Lower erg times are better; higher watts and technical ratings are better.
      const normalizedValue = field === "twoK" || field === "fiveK"
        ? (range.max - value) / (range.max - range.min)
        : (value - range.min) / (range.max - range.min);
      score += normalizedValue * weight; used += weight;
    }
    if (weights.seat > 0 && athlete.regularSeat) {
      // Seat preference is applied as a placement bonus, not as a general athlete ranking metric.
    }
    return used ? (score / used) * 100 : 50;
  };
}
function getSettings() {
  const orderedSelected = [...$("boatOrderList").children]
    .filter(li=>li.querySelector(".boat-enabled").checked)
    .map(li=>({boat:li.dataset.boat,name:li.querySelector("b").textContent}));
  const weights = {
    watts:Number($("weightWatts").value), tech:Number($("weightTech").value),
    twoK:Number($("weight2k").value), fiveK:Number($("weight5k").value),
    efficiency:Number($("weightEfficiency").value), seat:Number($("weightSeat").value)
  };
  return {
    boats:[...new Set(orderedSelected.map(item=>item.boat))], order:orderedSelected,
    intensity:document.querySelector('input[name="genIntensity"]:checked').value,
    strategy:document.querySelector('input[name="strategy"]:checked').value,
    weights, startingSide:$("startingSide").value, requireCox:$("requireCox").checked
  };
}
function sideForSeat(index, startingSide) {
  return index % 2 === 0 ? startingSide : (startingSide === "port" ? "starboard" : "port");
}
function eligibleRower(a, intensity) {
  return a.role !== "coxswain" && a.available && (a.intensities || []).includes(intensity);
}
function eligibleCox(a, intensity) {
  return a.role === "coxswain" && a.available && (a.intensities || []).includes(intensity);
}
function sideCompatible(a, side) { return a.side === "both" || a.side === side; }
function seatBonus(a, seat, weight) {
  if (!weight || !a.regularSeat) return 0;
  const normalizedSeat = a.regularSeat.toLowerCase().replace(" seat","");
  const target = seat.toLowerCase().replace(" seat","");
  return normalizedSeat === target ? weight * 0.18 : 0;
}
function makeBoatCrew(def, available, scoreFn, settings, usedIds, boatIndex) {
  const info = BOAT_INFO[def.boat], crew = [];
  for (let i=0;i<info.rowers;i++) {
    const seat = info.seats[i], side = sideForSeat(i, settings.startingSide);
    const candidates = available.filter(a=>!usedIds.has(a.id) && eligibleRower(a,settings.intensity) && sideCompatible(a,side));
    candidates.sort((a,b)=>(scoreFn(b)+seatBonus(b,seat,settings.weights.seat))-(scoreFn(a)+seatBonus(a,seat,settings.weights.seat)));
    const chosen = candidates[0];
    if (!chosen) { crew.push({seat,side,athlete:null}); continue; }
    usedIds.add(chosen.id); crew.push({seat,side,athlete:chosen});
  }
  let cox = null;
  if (info.cox && settings.requireCox) {
    cox = available.filter(a=>!usedIds.has(a.id) && eligibleCox(a,settings.intensity))
      .sort((a,b)=>scoreFn(b)-scoreFn(a))[0] || null;
    if (cox) usedIds.add(cox.id);
  }
  return {id:uid(),name:def.name,boat:def.boat,crew,cox,needsCox:info.cox && settings.requireCox};
}
function crewScore(boat, scoreFn) {
  const rowers = boat.crew.map(x=>x.athlete).filter(Boolean);
  if (!rowers.length) return 0;
  return rowers.reduce((sum,a)=>sum+scoreFn(a),0)/rowers.length;
}
function generateVarsity(settings, eligible, scoreFn) {
  const used = new Set(), lineups = [];
  for (const def of settings.order) lineups.push(makeBoatCrew(def,eligible,scoreFn,settings,used,lineups.length));
  return lineups;
}
function generateMixed(settings, eligible, scoreFn) {
  const used = new Set(), lineups = settings.order.map(def=>({id:uid(),name:def.name,boat:def.boat,crew:[],cox:null,needsCox:BOAT_INFO[def.boat].cox && settings.requireCox}));
  // Build all seat slots first; assign each next athlete to the boat with the lowest current average score,
  // while still enforcing seat-side compatibility.
  const slots = [];
  lineups.forEach((boat,bi)=>{
    BOAT_INFO[boat.boat].seats.forEach((seat,i)=>slots.push({boatIndex:bi,seat,side:sideForSeat(i,settings.startingSide),seatIndex:i}));
  });
  const sorted = [...eligible].filter(a=>eligibleRower(a,settings.intensity)).sort((a,b)=>scoreFn(b)-scoreFn(a));
  for (const athlete of sorted) {
    const possible = slots.filter(s=>!lineups[s.boatIndex].crew.some(c=>c.seat===s.seat) && sideCompatible(athlete,s.side));
    if (!possible.length) continue;
    possible.sort((a,b)=>{
      const avgA=crewScore(lineups[a.boatIndex],scoreFn), avgB=crewScore(lineups[b.boatIndex],scoreFn);
      const fillA=lineups[a.boatIndex].crew.length, fillB=lineups[b.boatIndex].crew.length;
      return (avgA + fillA*0.01) - (avgB + fillB*0.01);
    });
    const target=possible[0]; lineups[target.boatIndex].crew.push({seat:target.seat,side:target.side,athlete});
    used.add(athlete.id);
  }
  lineups.forEach(boat=>{
    boat.crew.sort((a,b)=>BOAT_INFO[boat.boat].seats.indexOf(a.seat)-BOAT_INFO[boat.boat].seats.indexOf(b.seat));
    if (boat.needsCox) {
      const cox=eligible.filter(a=>!used.has(a.id)&&eligibleCox(a,settings.intensity)).sort((a,b)=>scoreFn(b)-scoreFn(a))[0]||null;
      boat.cox=cox; if(cox) used.add(cox.id);
    }
    // Keep missing seats visible.
    BOAT_INFO[boat.boat].seats.forEach((seat,i)=>{
      if(!boat.crew.some(c=>c.seat===seat)) boat.crew.push({seat,side:sideForSeat(i,settings.startingSide),athlete:null});
    });
    boat.crew.sort((a,b)=>BOAT_INFO[boat.boat].seats.indexOf(a.seat)-BOAT_INFO[boat.boat].seats.indexOf(b.seat));
  });
  return lineups;
}
function generate() {
  const settings=getSettings();
  if(!settings.order.length){showToast("Select at least one crew in the boat ranking list.");return;}
  if(!state.athletes.length){showToast("Add athletes to the database first.");switchTab("athletes");return;}
  const eligible=state.athletes.filter(a=>a.available&&(a.intensities||[]).includes(settings.intensity));
  const rowers=eligible.filter(a=>a.role!=="coxswain").length;
  const needed=settings.order.reduce((n,d)=>n+BOAT_INFO[d.boat].rowers,0);
  if(rowers===0){showToast(`No rowers are eligible for ${settings.intensity}.`);return;}
  const scoreFn=athleteScoreParts(eligible,settings.weights);
  currentLineups=settings.strategy==="mixed"
    ? generateMixed(settings,eligible,scoreFn)
    : generateVarsity(settings,eligible,scoreFn);
  currentSettings=settings;
  renderEditor();
  switchTab("editor");
  const assigned=currentLineups.reduce((n,b)=>n+b.crew.filter(c=>c.athlete).length+(b.cox?1:0),0);
  showToast(`Generated ${currentLineups.length} boats. ${assigned} athletes assigned.`);
  if(rowers<needed) showToast(`Only ${rowers} eligible rowers for ${needed} seats. Some seats are open.`);
}
function renderRoster() {
  const search=$("rosterSearch").value.toLowerCase(), filter=$("rosterFilter").value;
  const list=state.athletes.filter(a=>(a.name||"").toLowerCase().includes(search)&&(filter==="all"||a.role===filter));
  $("athleteCount").textContent=state.athletes.length;
  $("emptyRoster").classList.toggle("hidden",state.athletes.length>0);
  $("rosterList").innerHTML=list.map(a=>{
    const isCox=a.role==="coxswain";
    return `<article class="athlete-card">
      <div class="athlete-card-top"><div><div class="athlete-name">${escapeHTML(a.name)}</div><div class="athlete-meta"><span>${isCox?"Coxswain":escapeHTML(a.side||"both").toUpperCase()}</span>${a.height?`<span>${escapeHTML(a.height)}</span>`:""}${a.weight?`<span>${escapeHTML(a.weight)} lbs</span>`:""}</div></div>
      <span class="pill ${a.available?"":"unavailable"}">${a.available?"Available":"Unavailable"}</span></div>
      ${isCox?`<div class="athlete-meta">Eligible: ${escapeHTML((a.intensities||[]).join(", ")||"None")}</div>`:
      `<div class="athlete-stats"><div class="stat-mini"><span>2K</span><b>${escapeHTML(a.twoK||"—")}</b></div><div class="stat-mini"><span>5K</span><b>${escapeHTML(a.fiveK||"—")}</b></div><div class="stat-mini"><span>Max watts</span><b>${escapeHTML(a.watts||"—")}</b></div></div>
      <div class="athlete-meta"><span>Tech: ${escapeHTML(a.tech||"—")}/10</span><span>Efficiency: ${escapeHTML(a.efficiency||"—")}/10</span><span>Seat: ${escapeHTML(a.regularSeat||"Any")}</span></div>`}
      <div class="card-actions"><button class="text-button" data-edit="${a.id}">Edit</button><button class="text-button" data-delete="${a.id}">Delete</button></div>
    </article>`;
  }).join("");
  $("rosterList").classList.toggle("hidden",state.athletes.length===0||list.length===0);
  if(state.athletes.length && list.length===0) $("rosterList").innerHTML='<p class="muted small">No athletes match your search.</p>';
  document.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>editAthlete(b.dataset.edit)));
  document.querySelectorAll("[data-delete]").forEach(b=>b.addEventListener("click",()=>deleteAthlete(b.dataset.delete)));
}
function updateRoleFields(){
  const isCox=$("role").value==="coxswain";
  document.querySelectorAll(".rower-only").forEach(el=>el.classList.toggle("hidden",isCox));
  $("side").value=isCox?"both":($("side").value||"both");
}
$("role").addEventListener("change",updateRoleFields);
function openForm(a=null) {
  $("athleteForm").classList.remove("hidden");
  $("formTitle").textContent=a?"Edit athlete":"Add athlete";
  $("athleteId").value=a?.id||"";
  $("name").value=a?.name||""; $("role").value=a?.role||"rower";
  $("weight").value=a?.weight||""; $("height").value=a?.height||""; $("efficiency").value=a?.efficiency??5;
  $("twoK").value=a?.twoK||""; $("fiveK").value=a?.fiveK||"";
  $("watts").value=a?.watts||""; $("tech").value=a?.tech??5;
  $("side").value=a?.side||"both"; $("regularSeat").value=a?.regularSeat||"";
  $("available").value=String(a?.available??true); $("injuryNotes").value=a?.injuryNotes||"";
  document.querySelectorAll('input[name="intensity"]').forEach(c=>c.checked=a?(a.intensities||[]).includes(c.value):true);
  updateRoleFields();
  $("athleteForm").scrollIntoView({behavior:"smooth",block:"start"});
}
function closeForm(){ $("athleteForm").classList.add("hidden"); $("athleteForm").reset(); updateRoleFields(); }
function editAthlete(id){const a=state.athletes.find(x=>x.id===id);if(a)openForm(a);}
function deleteAthlete(id){
  const a=state.athletes.find(x=>x.id===id); if(!a)return;
  if(!confirm(`Delete ${a.name} from the roster?`))return;
  state.athletes=state.athletes.filter(x=>x.id!==id); persist(); renderRoster(); renderEditor(); showToast("Athlete deleted.");
}
$("athleteForm").addEventListener("submit",e=>{
  e.preventDefault();
  const id=$("athleteId").value||uid();
  const athlete={
    id,name:$("name").value.trim(),role:$("role").value,weight:$("weight").value,height:$("height").value.trim(),
    twoK:$("twoK").value.trim(),fiveK:$("fiveK").value.trim(),watts:$("watts").value,tech:$("tech").value,efficiency:$("efficiency").value,
    side:$("side").value,regularSeat:$("regularSeat").value,available:$("available").value==="true",
    intensities:[...document.querySelectorAll('input[name="intensity"]:checked')].map(x=>x.value),
    injuryNotes:$("injuryNotes").value.trim()
  };
  if(!athlete.name){showToast("Enter an athlete name.");return;}
  if(athlete.role==="coxswain"){athlete.side="both";athlete.regularSeat="";athlete.twoK="";athlete.fiveK="";athlete.watts="";athlete.efficiency="";athlete.available=true;athlete.intensities=["UT2","AT","Race Pace"];athlete.injuryNotes="";}
  const index=state.athletes.findIndex(a=>a.id===id);
  if(index>=0)state.athletes[index]=athlete;else state.athletes.push(athlete);
  persist();closeForm();renderRoster();showToast("Athlete saved.");
});
$("addAthleteBtn").addEventListener("click",()=>openForm());
$("emptyAddBtn").addEventListener("click",()=>openForm());
$("closeFormBtn").addEventListener("click",closeForm);
$("cancelFormBtn").addEventListener("click",closeForm);
$("rosterSearch").addEventListener("input",renderRoster);
$("rosterFilter").addEventListener("change",renderRoster);

function updateWeightOutputs(){
  [["weightWatts","outWatts"],["weightEfficiency","outEfficiency"],["weightTech","outTech"],["weight2k","out2k"],["weight5k","out5k"],["weightSeat","outSeat"]].forEach(([input,out])=>$(out).textContent=$(input).value+"%");
}
["weightWatts","weightEfficiency","weightTech","weight2k","weight5k","weightSeat"].forEach(id=>$(id).addEventListener("input",updateWeightOutputs));
document.querySelectorAll('input[name="strategy"]').forEach(input=>input.addEventListener("change",()=>{
  document.querySelectorAll(".strategy-card").forEach(card=>card.classList.toggle("selected",card.querySelector("input").checked));
}));
$("generateBtn").addEventListener("click",generate);
$("addBoatBtn").addEventListener("click",addAnotherBoat);
$("regenerateBtn").addEventListener("click",()=>{if(currentSettings){generate();}else{switchTab("generator");}});
function setupBoatOrderDrag(){
  const list=$("boatOrderList");let dragged=null;
  [...list.children].forEach(li=>{
    li.draggable=true;
    li.addEventListener("dragstart",()=>{dragged=li;li.classList.add("dragging");});
    li.addEventListener("dragend",()=>{li.classList.remove("dragging");[...list.children].forEach(x=>x.classList.remove("drag-over"));});
    li.addEventListener("dragover",e=>{e.preventDefault();li.classList.add("drag-over");});
    li.addEventListener("dragleave",()=>li.classList.remove("drag-over"));
    li.addEventListener("drop",e=>{e.preventDefault();if(dragged&&dragged!==li){const children=[...list.children],from=children.indexOf(dragged),to=children.indexOf(li);if(from<to)li.after(dragged);else li.before(dragged);}li.classList.remove("drag-over");});
  });
}
function addAnotherBoat(){
  const type=$("extraBoatType").value;
  const count=[...$("boatOrderList").children].filter(li=>li.dataset.boat===type).length+1;
  const name=`${count}V ${type.replace("-","−")}`;
  const li=document.createElement("li");
  li.dataset.boat=type;
  li.innerHTML=`<input class="boat-enabled" type="checkbox" checked aria-label="Generate ${name}"><span class="drag-grip">⠿</span><b>${name}</b>`;
  $("boatOrderList").appendChild(li);
  setupBoatOrderDrag();
  showToast(`${name} added to boat list.`);
}

function renderEditor(){
  const has=currentLineups.length>0;
  $("generationNotice").classList.toggle("hidden",has);
  $("lineupSummary").classList.toggle("hidden",!has);
  if(!has){$("lineupsContainer").innerHTML="";renderPool();renderSaved();return;}
  const assigned=currentLineups.reduce((n,b)=>n+b.crew.filter(c=>c.athlete).length+(b.cox?1:0),0);
  const open=currentLineups.reduce((n,b)=>n+b.crew.filter(c=>!c.athlete).length+(b.needsCox&&!b.cox?1:0),0);
  $("lineupSummary").innerHTML=`<div class="summary-chip"><b>${currentLineups.length}</b>Boats created</div><div class="summary-chip"><b>${assigned}</b>Athletes assigned</div><div class="summary-chip"><b>${open}</b>Open seats / cox positions</div><div class="summary-chip"><b>${escapeHTML(currentSettings?.intensity||"—")}</b>Intensity</div>`;
  $("lineupsContainer").innerHTML=currentLineups.map((boat,bi)=>{
    const score=boat.crew.filter(c=>c.athlete).length?boat.crew.filter(c=>c.athlete).reduce((s,c)=>s+(c.athlete?athleteDisplayScore(c.athlete):0),0)/boat.crew.filter(c=>c.athlete).length:0;
    const seats=boat.crew.map((slot,si)=>seatHTML(boat,slot,bi,si)).join("");
    const cox=boat.needsCox?`<div class="seat-slot cox-slot" data-boat="${bi}" data-cox="true"><div class="seat-label"><span>Coxswain</span><span>COX</span></div>${boat.cox?`<div class="seat-athlete" draggable="true" data-athlete="${boat.cox.id}"><b>${escapeHTML(boat.cox.name)}</b><small>COX</small></div>`:`<div class="seat-empty">Drop coxswain here</div>`}</div>`:"";
    const complete=boat.crew.every(c=>c.athlete)&&(!boat.needsCox||boat.cox);
    return `<article class="boat-card"><div class="boat-card-header"><div><h3>${escapeHTML(boat.name)}</h3><small>${boat.boat} · ${boat.crew.filter(c=>c.athlete).length}/${BOAT_INFO[boat.boat].rowers} rowers${boat.needsCox?", cox required":""}</small></div><div class="boat-score"><b>${score.toFixed(0)}</b><span>Avg. score</span></div></div><div class="seat-list">${seats}${cox}</div><div class="boat-footer"><span>${complete?"All positions filled":"Needs athletes"}</span><span>${boat.crew.filter(c=>c.athlete).length} rowers assigned</span></div></article>`;
  }).join("");
  attachDropHandlers();renderPool();renderSaved();
}
function seatHTML(boat,slot,bi,si){
  return `<div class="seat-slot" data-boat="${bi}" data-seat="${escapeHTML(slot.seat)}"><div class="seat-label"><span>${escapeHTML(slot.seat)}</span><span class="seat-side">${slot.side.toUpperCase()}</span></div>${slot.athlete?`<div class="seat-athlete" draggable="true" data-athlete="${slot.athlete.id}"><b>${escapeHTML(slot.athlete.name)}</b><small>${slot.side.toUpperCase()}</small></div>`:`<div class="seat-empty">Drop rower here</div>`}</div>`;
}
function athleteDisplayScore(a){
  if(!currentSettings)return 50;
  const eligible=state.athletes.filter(x=>x.role!=="coxswain");
  return athleteScoreParts(eligible,currentSettings.weights)(a);
}
function renderPool(){
  const assigned=new Set();
  currentLineups.forEach(b=>{b.crew.forEach(s=>{if(s.athlete)assigned.add(s.athlete.id);});if(b.cox)assigned.add(b.cox.id);});
  const pool=state.athletes.filter(a=>!assigned.has(a.id));
  $("poolCount").textContent=`${pool.length} athlete${pool.length===1?"":"s"}`;
  $("athletePool").innerHTML=pool.map(a=>`<div class="pool-athlete" draggable="true" data-athlete="${a.id}">${escapeHTML(a.name)} <small>${a.role==="coxswain"?"COX":(a.side||"both").toUpperCase()}</small></div>`).join("")||'<span class="muted small">Everyone is assigned, or no unassigned athletes are available.</span>';
  attachDragSources();
}
function attachDragSources(){
  document.querySelectorAll("[data-athlete]").forEach(el=>{
    el.addEventListener("dragstart",e=>{dragAthleteId=el.dataset.athlete;e.dataTransfer.setData("text/plain",dragAthleteId);});
  });
}
function attachDropHandlers(){
  attachDragSources();
  document.querySelectorAll(".seat-slot").forEach(slot=>{
    slot.addEventListener("dragover",e=>{e.preventDefault();slot.classList.add("drop-target");});
    slot.addEventListener("dragleave",()=>slot.classList.remove("drop-target"));
    slot.addEventListener("drop",e=>{
      e.preventDefault();slot.classList.remove("drop-target");
      const id=e.dataTransfer.getData("text/plain")||dragAthleteId;
      if(id)moveAthlete(id,Number(slot.dataset.boat),slot.dataset.seat,slot.dataset.cox==="true");
    });
  });
}
function locateAthlete(id){
  for(let bi=0;bi<currentLineups.length;bi++){
    const boat=currentLineups[bi];
    for(let si=0;si<boat.crew.length;si++)if(boat.crew[si].athlete?.id===id)return{boatIndex:bi,seatIndex:si,type:"rower"};
    if(boat.cox?.id===id)return{boatIndex:bi,type:"cox"};
  }
  return null;
}
function moveAthlete(id,targetBoatIndex,targetSeat,isCoxTarget){
  const athlete=state.athletes.find(a=>a.id===id);if(!athlete)return;
  const targetBoat=currentLineups[targetBoatIndex];if(!targetBoat)return;
  const existing=locateAthlete(id);
  const isCox=athlete.role==="coxswain";
  if(isCox!==isCoxTarget){showToast(isCox?"Coxswimmers can only go in a coxswain position.":"Only coxswimmers can fill the coxswain position.");return;}
  if(!isCoxTarget){
    const slot=targetBoat.crew.find(s=>s.seat===targetSeat);if(!slot)return;
    if(!sideCompatible(athlete,slot.side)){showToast(`${athlete.name} is ${athlete.side}-only and cannot row ${slot.side}.`);return;}
    if(!athlete.available||!(athlete.intensities||[]).includes(currentSettings.intensity)){showToast(`${athlete.name} is not eligible for ${currentSettings.intensity}.`);return;}
  } else if(!athlete.available||!(athlete.intensities||[]).includes(currentSettings.intensity)){showToast(`${athlete.name} is not eligible for ${currentSettings.intensity}.`);return;}
  let targetOccupant=isCoxTarget?targetBoat.cox:targetBoat.crew.find(s=>s.seat===targetSeat)?.athlete||null;
  // Validate a possible swap before changing either seat.
  if(targetOccupant&&targetOccupant.id!==id){
    if(existing && existing.type==="rower" && !isCoxTarget){
      const oldSlot=currentLineups[existing.boatIndex].crew[existing.seatIndex];
      if(!sideCompatible(targetOccupant,oldSlot.side)){
        showToast("Swap blocked: the other athlete is not compatible with the original seat.");return;
      }
    } else {
      showToast("That position is occupied. Move the current athlete to the unassigned pool first.");return;
    }
  }
  // Remove dragged athlete from its old location.
  if(existing){
    if(existing.type==="cox")currentLineups[existing.boatIndex].cox=null;
    else currentLineups[existing.boatIndex].crew[existing.seatIndex].athlete=null;
  }
  // If the target was occupied, move its occupant into the athlete's previous seat.
  if(targetOccupant&&targetOccupant.id!==id){
    const oldSlot=currentLineups[existing.boatIndex].crew[existing.seatIndex];
    oldSlot.athlete=targetOccupant;
  }
  if(isCoxTarget)targetBoat.cox=athlete;
  else targetBoat.crew.find(s=>s.seat===targetSeat).athlete=athlete;
  renderEditor();showToast("Lineup updated.");
}
function renderSaved(){
  $("savedLineups").innerHTML=state.saved.map((s,i)=>`<div class="saved-row"><div><b>${escapeHTML(s.name)}</b><small>${escapeHTML(s.date)} · ${s.boats.length} boats</small></div><div><button class="text-button" data-load="${i}">Load</button><button class="text-button" data-remove="${i}">Delete</button></div></div>`).join("")||'<p class="muted small">No saved lineups yet.</p>';
  document.querySelectorAll("[data-load]").forEach(b=>b.addEventListener("click",()=>loadSaved(Number(b.dataset.load))));
  document.querySelectorAll("[data-remove]").forEach(b=>b.addEventListener("click",()=>{state.saved.splice(Number(b.dataset.remove),1);persist();renderSaved();}));
}
function saveLineup(){
  if(!currentLineups.length){showToast("Generate a lineup before saving.");return;}
  const name=prompt("Name this lineup:",`Lineup ${state.saved.length+1}`);if(!name)return;
  state.saved.unshift({name,date:new Date().toLocaleString(),boats:JSON.parse(JSON.stringify(currentLineups)),settings:currentSettings});
  persist();renderSaved();showToast("Lineup saved.");
}
function loadSaved(index){
  const saved=state.saved[index];if(!saved)return;
  currentLineups=saved.boats;currentSettings=saved.settings;renderEditor();switchTab("editor");showToast("Saved lineup loaded.");
}
$("saveLineupBtn").addEventListener("click",saveLineup);

$("exportBtn").addEventListener("click",()=>{
  const blob=new Blob([JSON.stringify(state,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob);
  const a=document.createElement("a");a.href=url;a.download="rowing-lineup-backup.json";a.click();URL.revokeObjectURL(url);
});
$("importFile").addEventListener("change",async e=>{
  const file=e.target.files[0];if(!file)return;
  try{const imported=JSON.parse(await file.text());if(!Array.isArray(imported.athletes)||!Array.isArray(imported.saved))throw new Error();
    if(!confirm("Importing will replace the roster and saved lineups currently in this browser. Continue?"))return;
    state=imported;persist();renderRoster();renderEditor();showToast("Data imported.");
  }catch{showToast("That file could not be imported. Choose a valid lineup backup.");}
  e.target.value="";
});

function init(){
  renderRoster();renderEditor();updateWeightOutputs();setupBoatOrderDrag();
}
init();
