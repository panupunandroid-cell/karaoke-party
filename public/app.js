const socket = io();
const $ = id => document.getElementById(id);
let roomId = location.pathname.match(/^\/(?:join|room)\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase();
let room = null, isHost = false, hostToken = null, nickname = "", player = null, playerReady = false, lastVideo = null, started = false;
const hostKey = id => `karaoke-host-${id}`;
function toast(msg){const el=$("toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2400)}
function show(id){["home","joinView","roomView"].forEach(x=>$(x).classList.add("hidden"));$(id).classList.remove("hidden")}
function hostAction(action, extra={}){socket.emit("host:action",{action,...extra},r=>{if(!r?.ok)toast(r?.error||"ทำรายการไม่สำเร็จ")})}
async function createRoom(){
 const name=$("roomName").value.trim()||"Karaoke Party";
 $("createBtn").disabled=true;
 try{
  const r=await fetch("/api/rooms",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name})});
  const data=await r.json(); if(!r.ok)throw Error(data.error);
  localStorage.setItem(hostKey(data.room.id),data.hostToken);
  history.pushState({}, "", `/room/${data.room.id}`);
  roomId=data.room.id; hostToken=data.hostToken; nickname="เจ้าของห้อง"; connectRoom();
  $("qrImage").src=data.qr; window.joinUrl=data.joinUrl;
 }catch(e){toast(e.message||"สร้างห้องไม่สำเร็จ")}finally{$("createBtn").disabled=false}
}
function connectRoom(){
 if(!roomId)return;
 const isJoin=location.pathname.startsWith("/join/");
 if(isJoin){show("joinView");fetch(`/api/rooms/${roomId}`).then(r=>r.json()).then(d=>{$("joinRoomName").textContent=d.name||"Karaoke Party"}).catch(()=>{$("joinError").textContent="ไม่พบห้องนี้"});return}
 show("roomView");
 hostToken=hostToken||localStorage.getItem(hostKey(roomId));
 socket.emit("room:join",{roomId,nickname:nickname||"เจ้าของห้อง",hostToken},res=>{
  if(!res.ok){toast(res.error);show("home");return}
  isHost=res.isHost; room=res.room; render();
  $("manageBtn").classList.toggle("hidden",!isHost);$("nextBtn").classList.toggle("hidden",!isHost);
  $("mobileRequest").classList.toggle("hidden",isHost);
  $("qrImage").src=`/api/rooms/${roomId}/qr`;
  if(isHost)loadQr();
 });
}
async function loadQr(){
 const url=`${location.origin}/join/${roomId}`;
 $("copyJoin").onclick=()=>copy(url);$("copyLink").onclick=()=>copy(url);
 $("qrImage").src=`/api/rooms/${roomId}/qr`; window.joinUrl=url;
}
function copy(s){navigator.clipboard?.writeText(s).then(()=>toast("คัดลอกลิงก์แล้ว")).catch(()=>toast(s))}
function render(){
 if(!room)return;
 $("roomTitle").textContent=room.name;$("roomCode").textContent=`ROOM ${room.id}`;
 $("queueCount").textContent=room.queue.length;
 const current=room.current;
 $("nowTitle").textContent=current?(current.title||"YouTube Karaoke"):"รอเพลงแรกจากเพื่อน ๆ";
 $("nowUser").textContent=current?`ขอโดย ${current.user}`:"—";
 const list=$("queueList");
 if(!room.queue.length){list.innerHTML='<div class="empty">ยังไม่มีเพลงในคิว<br>ส่งเพลงแรกมาได้เลย 🎤</div>'}
 else list.innerHTML=room.queue.map((s,i)=>`<div class="song"><div class="song-num">${String(i+1).padStart(2,"0")}</div><div style="min-width:0"><div class="song-title">${esc(s.title||"YouTube Karaoke")}</div><div class="song-user">โดย ${esc(s.user)}</div></div>${isHost?`<div class="song-controls"><button data-act="move-up" data-id="${s.id}">↑</button><button data-act="move-down" data-id="${s.id}">↓</button><button data-act="remove" data-id="${s.id}">✕</button></div>`:""}</div>`).join("");
 list.querySelectorAll("button[data-act]").forEach(b=>b.onclick=()=>hostAction(b.dataset.act,{songId:b.dataset.id}));
 if(isHost){$("intakeBtn").textContent=room.accepting?"หยุดรับเพลงชั่วคราว":"เปิดรับเพลง";$("limitSelect").value=room.perUserLimit}
 if(current && playerReady && lastVideo!==current.videoId){lastVideo=current.videoId;player.loadVideoById(current.videoId)}
 if(!current){lastVideo=null;if(playerReady)player.stopVideo()}
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
window.onYouTubeIframeAPIReady=()=>{player=new YT.Player("player",{width:"100%",height:"100%",videoId:"",playerVars:{autoplay:0,controls:1,rel:0,playsinline:1,modestbranding:1},events:{onReady:()=>{playerReady=true},onStateChange:e=>{if(e.data===YT.PlayerState.ENDED&&isHost)hostAction("next")},onError:()=>toast("วิดีโอนี้เล่นไม่ได้ กรุณาข้ามเพลง")}})};
$("createBtn").onclick=createRoom;
$("joinBtn").onclick=()=>{nickname=$("nickname").value.trim();if(!nickname){$("joinError").textContent="กรุณาใส่ชื่อเล่น";return}history.pushState({},"",`/room/${roomId}`);connectRoom()};
$("startBtn").onclick=()=>{started=true;$("playerPlaceholder").classList.add("hidden");if(room?.current&&playerReady){lastVideo=room.current.videoId;player.loadVideoById(room.current.videoId)}else toast("รอเพลงแรกเข้าคิว")};
$("nextBtn").onclick=()=>hostAction("next");
$("addSong").onclick=()=>{const url=$("songUrl").value.trim();const title=$("songTitle").value.trim();$("addStatus").textContent="กำลังเพิ่มเพลง…";socket.emit("song:add",{url,title},r=>{$("addStatus").textContent=r.ok?"เพิ่มเพลงเข้าคิวแล้ว ✓":r.error;if(r.ok){$("songUrl").value="";$("songTitle").value=""}})};
$("manageBtn").onclick=()=>$("managePanel").classList.toggle("hidden");
$("closeManage").onclick=()=>$("managePanel").classList.add("hidden");
$("intakeBtn").onclick=()=>hostAction("toggle-intake",{value:!room.accepting});
$("limitSelect").onchange=e=>hostAction("limit",{value:e.target.value});
$("clearQueue").onclick=()=>{if(confirm("ยืนยันล้างคิวเพลงที่รอทั้งหมด?"))hostAction("clear")};
$("copyJoin").onclick=()=>copy(window.joinUrl||`${location.origin}/join/${roomId}`);
socket.on("room:update",r=>{room=r;render()});
window.addEventListener("popstate",()=>{roomId=location.pathname.match(/^\/(?:join|room)\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase();if(roomId)connectRoom();else show("home")});
if(roomId)connectRoom();else show("home");
