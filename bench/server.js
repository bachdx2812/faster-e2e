// App mẫu: login + danh sách todo (SPA vanilla JS + API JSON)
import http from 'node:http';
const sessions = new Map();
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bench</title>
<style>body{font:14px system-ui;margin:24px}li{padding:6px;border-bottom:1px solid #ddd;display:flex;gap:8px}
.done span{text-decoration:line-through;opacity:.5}#app{max-width:640px}.card{box-shadow:0 2px 12px #0002;border-radius:8px;padding:16px}</style></head>
<body><div id="app" class="card">
<form id="loginForm"><input id="user" placeholder="user"><input id="pass" type="password" placeholder="pass"><button id="login">Login</button></form>
<div id="main" hidden><h1 id="hello"></h1><input id="new" placeholder="new todo"><p id="counter"></p><ul id="list"></ul></div></div>
<script>
let token, todos=[];
const $=s=>document.querySelector(s);
function render(){ $('#list').innerHTML=''; for(const t of todos){const li=document.createElement('li'); if(t.done) li.className='done';
  const cb=document.createElement('input'); cb.type='checkbox'; cb.checked=t.done; cb.onchange=async()=>{await api('/api/toggle',{id:t.id}); await load();};
  const sp=document.createElement('span'); sp.textContent=t.text; li.append(cb,sp); $('#list').append(li);} 
  $('#counter').textContent=todos.filter(t=>t.done).length+'/'+todos.length; }
async function api(p,body){const r=await fetch(p,{method:'POST',headers:{'content-type':'application/json','x-token':token||''},body:JSON.stringify(body||{})});return r.json();}
async function load(){todos=(await api('/api/list')).todos; render();}
$('#loginForm').onsubmit=async e=>{e.preventDefault(); const r=await api('/api/login',{user:$('#user').value,pass:$('#pass').value}); if(!r.token) return; token=r.token; $('#loginForm').hidden=true; $('#main').hidden=false; $('#hello').textContent='Hi '+$('#user').value; await load();};
$('#new').onkeydown=async e=>{if(e.key!=='Enter')return; await api('/api/add',{text:$('#new').value}); $('#new').value=''; await load();};
</script></body></html>`;
const srv = http.createServer((req, res) => {
  if (req.method === 'GET') { res.writeHead(200, {'content-type':'text/html'}); return res.end(html); }
  let b=''; req.on('data',c=>b+=c); req.on('end',()=>{
    const body = b ? JSON.parse(b) : {}; const tok = req.headers['x-token']; let out={};
    if (req.url==='/api/login') { if (body.pass==='secret'){ const t=Math.random().toString(36).slice(2); sessions.set(t, Array.from({length:300},(_,i)=>({id:i,text:'item '+i,done:false}))); out={token:t}; } }
    else { const todos=sessions.get(tok); if(!todos){res.writeHead(401);return res.end('{}');}
      if (req.url==='/api/add') todos.push({id:todos.length,text:body.text,done:false});
      if (req.url==='/api/toggle') todos[body.id].done=!todos[body.id].done;
      out={todos}; }
    res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify(out)); });
});
srv.listen(process.env.PORT||4599, ()=>console.log('ready'));
