// ── State ─────────────────────────────────────────────────────────────────────
let currentUser = null;
let currentPage = 'dashboard';
let uploadedFileUrl = '';
let siteConfigPromise = null;
// Whether the server currently enforces email verification — the unverified
// lockout below is a UI reflection of a server-side gate, and the server can
// have it toggled off (Settings → Access Control), so the client needs to
// know that too instead of assuming it's always on.
function getSiteConfig(){
  if (!siteConfigPromise) siteConfigPromise = api('GET','/api/public/stats').catch(()=>({require_email_verification:true}));
  return siteConfigPromise;
}

// ── API ───────────────────────────────────────────────────────────────────────
async function api(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' }, credentials: 'include' };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ── Auth ──────────────────────────────────────────────────────────────────────
const AUTH_FORMS=['login-form','register-form','twofa-form','forgot-form','reset-form'];
function showAuthForm(id,subtitle){
  AUTH_FORMS.forEach(f=>document.getElementById(f).style.display=(f===id?'':'none'));
  document.getElementById('auth-subtitle').textContent=subtitle;
  clearAuthError();
}
function showLogin() { showAuthForm('login-form','Invite-only file hosting'); }
function showRegister() { showAuthForm('register-form','Create your account'); }
function showForgot() { showAuthForm('forgot-form','Reset your password'); }
function showReset() {
  showAuthForm('reset-form','Enter your reset code');
  const email=document.getElementById('forgot-email').value.trim();
  if (email) document.getElementById('reset-email').value=email;
}
function setAuthError(msg) { const el=document.getElementById('auth-error'); el.textContent=msg; el.style.display=''; }
function clearAuthError() { document.getElementById('auth-error').style.display='none'; }

let pendingTwoFactorToken = null;

async function doLogin() {
  clearAuthError();
  const username=document.getElementById('login-user').value.trim();
  const password=document.getElementById('login-pass').value;
  if (!username||!password) return setAuthError('All fields required');
  try {
    const d=await api('POST','/api/auth/login',{username,password});
    if (d.requires_2fa) {
      pendingTwoFactorToken = d.pending_token;
      showAuthForm('twofa-form','Two-factor verification');
      document.getElementById('twofa-code').focus();
      return;
    }
    currentUser=d.user; showApp();
  }
  catch(e){ setAuthError(e.message); }
}
async function doTwoFactorLogin() {
  clearAuthError();
  const code=document.getElementById('twofa-code').value.trim();
  if (!code) return setAuthError('Enter your 6-digit code');
  try { const d=await api('POST','/api/auth/2fa/login',{pending_token:pendingTwoFactorToken,code}); currentUser=d.user; showApp(); }
  catch(e){ setAuthError(e.message); }
}
async function doForgotPassword() {
  clearAuthError();
  const email=document.getElementById('forgot-email').value.trim();
  if (!email) return setAuthError('Enter your email');
  try {
    const d=await api('POST','/api/auth/forgot-password',{email});
    toast(d.message||'If that email is registered, a reset code has been sent.','success');
    showReset();
  } catch(e){ setAuthError(e.message); }
}
async function doResetPassword() {
  clearAuthError();
  const email=document.getElementById('reset-email').value.trim();
  const code=document.getElementById('reset-code').value.trim();
  const new_password=document.getElementById('reset-newpass').value;
  if (!email||!code||!new_password) return setAuthError('All fields required');
  try {
    await api('POST','/api/auth/reset-password',{email,code,new_password});
    toast('Password reset — sign in with your new password','success');
    showLogin();
  } catch(e){ setAuthError(e.message); }
}
async function doRegister() {
  clearAuthError();
  const invite_code=document.getElementById('reg-invite').value.trim().toUpperCase();
  const username=document.getElementById('reg-user').value.trim();
  const email=document.getElementById('reg-email').value.trim();
  const password=document.getElementById('reg-pass').value;
  if (!username||!email||!password) return setAuthError('All fields required');
  try { const d=await api('POST','/api/auth/register',{invite_code,username,email,password}); currentUser=d.user; showApp(); }
  catch(e){ setAuthError(e.message); }
}
async function doLogout() {
  try{ await api('POST','/api/auth/logout'); }catch{}
  currentUser=null;
  document.getElementById('app-screen').style.display='none';
  document.getElementById('auth-screen').style.display='flex';
  showLogin();
}

document.addEventListener('keydown',(e)=>{
  const auth=document.getElementById('auth-screen');
  if (auth&&auth.style.display!=='none'&&e.key==='Enter') {
    const visible=id=>{const el=document.getElementById(id);return el&&el.style.display!=='none';};
    if (visible('twofa-form')) doTwoFactorLogin();
    else if (visible('forgot-form')) doForgotPassword();
    else if (visible('reset-form')) doResetPassword();
    else if (visible('register-form')) doRegister();
    else doLogin();
  }
  if (e.key==='u'&&!e.target.matches('input,textarea,select')) openUpload();
});

document.addEventListener('paste',(e)=>{
  const appScreen=document.getElementById('app-screen');
  if (!appScreen||appScreen.style.display==='none') return;
  if (e.target.matches('input,textarea')) return;
  const items=(e.clipboardData||{}).items||[];
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file=item.getAsFile();
      if (!file) continue;
      openUpload();
      selectFile(new File([file],`pasted-${Date.now()}.${(item.type.split('/')[1]||'png')}`,{type:item.type}));
      toast('Pasted from clipboard — review and upload','info');
      break;
    }
  }
});

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  try { const d=await api('GET','/api/auth/me'); currentUser=d.user; showApp(); }
  catch { document.getElementById('auth-screen').style.display='flex'; document.getElementById('app-screen').style.display='none'; }
}

async function showApp() {
  document.getElementById('auth-screen').style.display='none';
  document.getElementById('app-screen').style.display='flex';
  document.getElementById('sidebar-username').textContent=currentUser.username;
  document.getElementById('sidebar-role').textContent=currentUser.role.toUpperCase();
  document.getElementById('sidebar-avatar').textContent=currentUser.username[0].toUpperCase();
  const adminNav=document.getElementById('admin-nav');
  if (adminNav) adminNav.style.display=['admin','mod'].includes(currentUser.role)?'':'none';
  const cfg=await getSiteConfig();
  currentUser.__verificationRequired=cfg.require_email_verification!==false;
  applyVerificationLock();
  navigate('dashboard');
}

// An unverified account is blocked server-side from every endpoint except
// verify-email/resend-verification/me/logout (when verification is required
// at all) — this just keeps the UI honest about that instead of presenting
// nav items and buttons that would 403.
function isLocked(){ return currentUser && !currentUser.verified && currentUser.__verificationRequired; }
function applyVerificationLock(){
  const locked=isLocked();
  document.querySelectorAll('.nav-item').forEach(el=>{
    el.style.opacity=locked?'0.4':'';
    el.style.pointerEvents=locked?'none':'';
  });
  const search=document.getElementById('topbar-search');
  if (search) search.style.display=locked?'none':'';
  const uploadBtn=document.getElementById('topbar-upload-btn');
  if (uploadBtn) uploadBtn.style.display=locked?'none':'';
}

// ── Navigation ────────────────────────────────────────────────────────────────
const PAGE_TITLES={dashboard:'Dashboard',files:'My Files',urls:'Short URLs',albums:'Albums',analytics:'Analytics',invites:'Invites',sharex:'ShareX Setup',settings:'Settings',admin:'Admin Panel','verify-required':'Verify Email'};
function navigate(page) {
  if (isLocked()) page='verify-required';
  else if (page==='admin'&&currentUser&&!['admin','mod'].includes(currentUser.role)) page='dashboard';
  currentPage=page;
  document.querySelectorAll('.nav-item').forEach(el=>el.classList.toggle('active',el.dataset.page===page));
  document.getElementById('topbar-title').textContent=PAGE_TITLES[page]||page;
  document.getElementById('content').innerHTML='<div style="display:flex;align-items:center;justify-content:center;height:200px;color:var(--text3)">Loading…</div>';
  PAGES[page]();
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function toast(msg,type='info'){
  const el=document.createElement('div'); el.className=`toast toast-${type}`; el.textContent=msg;
  document.getElementById('toasts').appendChild(el); setTimeout(()=>el.remove(),3500);
}
function copy(text,label='Copied'){navigator.clipboard.writeText(text).then(()=>toast(label+' to clipboard!','success'));}

// ── Generic modal (albums, QR codes, 2FA setup, etc.) ──────────────────────────
function showModal(title,bodyHtml){
  closeModal();
  const el=document.createElement('div');
  el.className='modal-overlay'; el.id='generic-modal';
  el.onclick=(e)=>{ if(e.target===el) closeModal(); };
  el.innerHTML=`<div class="modal"><div class="modal-title">${title}<button class="icon-btn" onclick="closeModal()">✕</button></div>${bodyHtml}</div>`;
  document.body.appendChild(el);
}
function closeModal(){ const el=document.getElementById('generic-modal'); if(el) el.remove(); }

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtSize(b){if(!b||b===0)return'0 B';if(b<1024)return b+' B';if(b<1048576)return(b/1024).toFixed(1)+' KB';if(b<1073741824)return(b/1048576).toFixed(1)+' MB';if(b<1099511627776)return(b/1073741824).toFixed(1)+' GB';return(b/1099511627776).toFixed(1)+' TB';}
function escapeHtmlJs(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function applyEmbedTemplateJs(s,vars){return String(s||'').replace(/\{filename\}/g,vars.filename||'').replace(/\{size\}/g,vars.size||'').replace(/\{uploader\}/g,vars.uploader||'');}
function fmtNum(n){return n>=1000000?(n/1000000).toFixed(1)+'M':n>=1000?(n/1000).toFixed(1)+'k':String(n||0);}
function fmtDate(iso){return new Date(iso).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});}
function fileIcon(m){if(!m)return'📄';if(m.startsWith('image/'))return'🖼️';if(m.startsWith('video/'))return'🎬';if(m.startsWith('audio/'))return'🎵';if(m.includes('zip')||m.includes('tar'))return'📦';if(m.includes('pdf'))return'📑';return'📄';}
function badge(text,cls){return`<span class="badge badge-${cls}">${text}</span>`;}
function roleBadge(r){const c={admin:'amber',mod:'accent',user:'gray'};return badge(r,c[r]||'gray');}

// ── Upload ────────────────────────────────────────────────────────────────────
let selectedFile=null;
function openUpload(){document.getElementById('upload-modal').style.display='flex';}
function closeUpload(){document.getElementById('upload-modal').style.display='none';resetUpload();}
function resetUpload(){
  selectedFile=null;
  ['upload-zone','upload-options','upload-progress','upload-result','upload-actions'].forEach(id=>{
    const el=document.getElementById(id); if(el) el.style.display=id==='upload-zone'?'':'none';
  });
  const fi=document.getElementById('file-input'); if(fi) fi.value='';
  const sub=document.getElementById('upload-zone-sub'); if(sub) sub.textContent='Any file type · Max 100 MB';
}
function onDragOver(e){e.preventDefault();document.getElementById('upload-zone').classList.add('drag');}
function onDragLeave(){document.getElementById('upload-zone').classList.remove('drag');}
function onDrop(e){e.preventDefault();document.getElementById('upload-zone').classList.remove('drag');if(e.dataTransfer.files[0])selectFile(e.dataTransfer.files[0]);}
function onFileSelect(e){if(e.target.files[0])selectFile(e.target.files[0]);}
function selectFile(file){
  selectedFile=file;
  document.getElementById('upload-zone-sub').textContent=`${file.name} · ${fmtSize(file.size)}`;
  document.getElementById('upload-options').style.display='';
  document.getElementById('upload-actions').style.display='';
}
async function doUpload(){
  if(!selectedFile)return;
  const fd=new FormData(); fd.append('file',selectedFile);
  const pw=document.getElementById('upload-password').value;
  const exp=document.getElementById('upload-expires').value;
  const priv=document.getElementById('upload-private').checked;
  if(pw)fd.append('password',pw);
  if(exp)fd.append('expires_at',new Date(Date.now()+parseInt(exp)*86400000).toISOString());
  if(priv)fd.append('private','1');
  document.getElementById('upload-options').style.display='none';
  document.getElementById('upload-actions').style.display='none';
  document.getElementById('upload-zone').style.display='none';
  document.getElementById('upload-progress').style.display='';
  document.getElementById('upload-filename').textContent=selectedFile.name;
  const xhr=new XMLHttpRequest();
  xhr.upload.onprogress=(e)=>{if(e.lengthComputable){const p=Math.round(e.loaded/e.total*100);document.getElementById('upload-bar').style.width=p+'%';document.getElementById('upload-pct').textContent=p+'%';}};
  xhr.onload=()=>{
    const data=JSON.parse(xhr.responseText);
    if(xhr.status===200){uploadedFileUrl=data.url;document.getElementById('upload-progress').style.display='none';document.getElementById('upload-result').style.display='';document.getElementById('upload-url-box').textContent=data.url;toast('File uploaded!','success');if(currentPage==='files')navigate('files');}
    else{toast(data.error||'Upload failed','error');resetUpload();document.getElementById('upload-zone').style.display='';}
  };
  xhr.onerror=()=>{toast('Upload failed','error');resetUpload();document.getElementById('upload-zone').style.display='';};
  xhr.open('POST','/upload'); xhr.withCredentials=true; xhr.send(fd);
}
function copyUploadUrl(){copy(uploadedFileUrl,'URL');}
function openUploadedFile(){window.open(uploadedFileUrl,'_blank');}

function globalSearch(e){
  if(e.key==='Enter'){navigate('files');setTimeout(()=>{const b=document.getElementById('file-search-box');if(b){b.value=e.target.value;b.dispatchEvent(new Event('input'));}},300);}
}
async function regenApiKey(){
  if(!confirm('Regenerate your API key? Current key stops working immediately.'))return;
  try{await api('POST','/api/auth/regenerate-key');toast('New API key generated','success');navigate(currentPage);}
  catch(e){toast(e.message,'error');}
}

// ── Pages ─────────────────────────────────────────────────────────────────────
const PAGES={
  dashboard:async()=>{
    const[me,fd]=await Promise.all([api('GET','/api/auth/me'),api('GET','/api/files?limit=5')]);
    const u=me.user,pct=u.storage_limit>0?(u.storage_used/u.storage_limit*100).toFixed(1):0;
    const fillClass=pct>90?'danger':pct>70?'warn':'';
    const tv=fd.files.reduce((s,f)=>s+(f.views||0),0);
    document.getElementById('content').innerHTML=`
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-label">Files</div><div class="stat-value">${(fd.pagination?.total||0).toLocaleString()}</div><div class="stat-sub">all time</div></div>
        <div class="stat-card"><div class="stat-label">Total Views</div><div class="stat-value">${fmtNum(tv)}</div><div class="stat-sub">recent files</div></div>
        <div class="stat-card"><div class="stat-label">Storage Used</div><div class="stat-value">${fmtSize(u.storage_used)}</div><div class="stat-sub">of ${fmtSize(u.storage_limit)}</div><div class="storage-bar"><div class="storage-fill ${fillClass}" style="width:${pct}%"></div></div></div>
        <div class="stat-card accent"><div class="stat-label">Role</div><div class="stat-value" style="text-transform:capitalize;font-size:22px">${u.role}</div><div class="stat-sub">Member since ${fmtDate(u.created_at)}</div></div>
      </div>
      <div class="two-col">
        <div class="card">
          <div class="card-title">Recent Files</div>
          ${fd.files.length?fd.files.map(f=>`<div class="file-row"><div class="file-icon-cell">${fileIcon(f.mime_type)}</div><div style="overflow:hidden;flex:1"><div class="file-name">${f.original_name}</div><div class="file-meta">${fmtSize(f.size)} · ${fmtNum(f.views)} views · ${fmtDate(f.created_at)}</div></div><div class="file-actions"><button class="icon-btn" onclick="copy('${f.url}','URL')" title="Copy">⎘</button><button class="icon-btn" onclick="window.open('${f.url}','_blank')">↗</button></div></div>`).join(''):'<div style="text-align:center;padding:32px;color:var(--text3)">No files yet!</div>'}
          <div class="mt-16"><button class="btn btn-sm" onclick="navigate(\'files\')">View all →</button></div>
        </div>
        <div class="card">
          <div class="card-title">Quick Actions</div>
          <div style="display:flex;flex-direction:column;gap:10px">
            <button class="btn btn-primary" onclick="openUpload()" style="justify-content:center">📤 Upload file</button>
            <button class="btn" onclick="navigate(\'sharex\')" style="justify-content:center">⚙ Setup ShareX</button>
            <button class="btn" onclick="navigate(\'invites\')" style="justify-content:center">✉ Manage invites</button>
            <button class="btn" onclick="navigate(\'albums\')" style="justify-content:center">🖼 Manage albums</button>
            <button class="btn" onclick="navigate(\'analytics\')" style="justify-content:center">◈ Analytics</button>
          </div>
          <div style="margin-top:20px"><div class="card-title">API Key</div>
          <div class="code-box" style="font-size:11px;padding:10px 12px;word-break:break-all;white-space:pre-wrap">${u.api_key}</div>
          <div class="flex mt-16 gap-8"><button class="btn btn-sm" onclick="copy('${u.api_key}','API key')">Copy</button><button class="btn btn-sm btn-danger" onclick="regenApiKey()">Regenerate</button></div></div>
        </div>
      </div>`;
  },

  files:async()=>{
    let page=1,search='',view='active';
    async function load(){
      if(view==='trash')return loadTrash();
      const data=await api('GET',`/api/files?page=${page}&limit=20${search?'&q='+encodeURIComponent(search):''}`);
      const{files:list,pagination:pg}=data;
      document.getElementById('content').innerHTML=`
        <div class="section-header"><div class="section-title">My Files</div><div class="flex gap-8"><input type="text" placeholder="Search…" style="width:200px" value="${search}" id="file-search-box"><button class="btn" onclick="swView('trash')">🗑 Trash</button><button class="btn btn-primary" onclick="openUpload()">+ Upload</button></div></div>
        <div class="card" style="padding:0;overflow:hidden"><div class="table-wrap"><table>
          <thead><tr><th></th><th>Filename</th><th>Size</th><th>Views</th><th>Downloads</th><th>Uploaded</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${list.length?list.map(f=>`<tr><td style="width:44px;padding:8px 12px"><div class="file-icon-cell" style="margin:0">${fileIcon(f.mime_type)}</div></td><td><div style="font-weight:500;color:var(--text);max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${f.original_name}</div><div class="mono text-muted" style="font-size:11px">${f.slug}</div></td><td>${fmtSize(f.size)}</td><td>${fmtNum(f.views)}</td><td>${fmtNum(f.downloads)}</td><td>${fmtDate(f.created_at)}</td><td>${f.is_private?badge('Private','amber'):badge('Public','green')}</td><td><div class="flex gap-8"><button class="icon-btn" onclick="copy('${f.url}','URL')" title="Copy">⎘</button><button class="icon-btn" onclick="window.open('${f.url}','_blank')">↗</button><button class="icon-btn" onclick="assignAlbum('${f.slug}')" title="Add to album">🖼</button><button class="icon-btn" onclick="delFile('${f.slug}')" style="color:var(--red)" title="Move to trash">🗑</button></div></td></tr>`).join(''):'<tr><td colspan="8" style="text-align:center;padding:40px;color:var(--text3)">No files</td></tr>'}</tbody>
        </table></div></div>
        <div class="pagination"><button class="page-btn" onclick="chPage(${page-1})" ${page<=1?'disabled':''}>←</button><span style="font-size:13px;color:var(--text2)">Page ${pg.page} of ${pg.totalPages||1} · ${pg.total} files</span><button class="page-btn" onclick="chPage(${page+1})" ${!pg.hasNext?'disabled':''}>→</button></div>`;
      document.getElementById('file-search-box').oninput=(e)=>{search=e.target.value;page=1;load();};
      window.chPage=(p)=>{if(p>=1&&p<=(pg.totalPages||1)){page=p;load();}};
      window.delFile=async(slug)=>{if(!confirm('Move to trash? You can restore it later.'))return;try{await api('DELETE',`/api/files/${slug}`);toast('Moved to trash','success');load();}catch(e){toast(e.message,'error');}};
      window.assignAlbum=async(slug)=>{
        try{
          const d=await api('GET','/api/albums');
          const opts=d.albums.length?d.albums.map(a=>`<button class="btn w-full mb-16" style="justify-content:flex-start" onclick="doAssignAlbum('${slug}','${a.id}')">🖼 ${a.name}</button>`).join(''):'<div class="hint">No albums yet — create one from the Albums page.</div>';
          showModal('Add to album',`<div>${opts}<button class="btn btn-ghost w-full" onclick="doAssignAlbum('${slug}',null)">Remove from album</button></div>`);
        }catch(e){toast(e.message,'error');}
      };
      window.doAssignAlbum=async(slug,albumId)=>{try{await api('PATCH',`/api/files/${slug}/album`,{album_id:albumId});toast(albumId?'Added to album':'Removed from album','success');closeModal();}catch(e){toast(e.message,'error');}};
    }
    async function loadTrash(){
      const data=await api('GET','/api/files/trash');
      const{files:list,retention_days}=data;
      document.getElementById('content').innerHTML=`
        <div class="section-header"><div class="section-title">Trash</div><button class="btn" onclick="swView('active')">← Back to files</button></div>
        <div class="card mb-24" style="padding:14px 20px;font-size:13px;color:var(--text2)">Trashed files are kept for ${retention_days} days, then permanently deleted.</div>
        <div class="card" style="padding:0;overflow:hidden"><div class="table-wrap"><table>
          <thead><tr><th></th><th>Filename</th><th>Size</th><th>Deleted</th><th>Actions</th></tr></thead>
          <tbody>${list.length?list.map(f=>{
            const daysLeft=Math.max(0,retention_days-Math.floor((Date.now()-new Date(f.deleted_at))/86400000));
            return `<tr><td style="width:44px;padding:8px 12px"><div class="file-icon-cell" style="margin:0">${fileIcon(f.mime_type)}</div></td><td><div style="font-weight:500;color:var(--text)">${f.original_name}</div><div class="mono text-muted" style="font-size:11px">${daysLeft} day${daysLeft===1?'':'s'} left</div></td><td>${fmtSize(f.size)}</td><td>${fmtDate(f.deleted_at)}</td><td><div class="flex gap-8"><button class="btn btn-sm btn-success" onclick="restoreFile('${f.slug}')">Restore</button><button class="btn btn-sm btn-danger" onclick="purgeFile('${f.slug}')">Delete forever</button></div></td></tr>`;
          }).join(''):'<tr><td colspan="5" style="text-align:center;padding:40px;color:var(--text3)">Trash is empty</td></tr>'}</tbody>
        </table></div></div>`;
      window.restoreFile=async(slug)=>{try{await api('POST',`/api/files/${slug}/restore`);toast('Restored','success');loadTrash();}catch(e){toast(e.message,'error');}};
      window.purgeFile=async(slug)=>{if(!confirm('Permanently delete this file? This cannot be undone.'))return;try{await api('DELETE',`/api/files/${slug}/permanent`);toast('Permanently deleted','success');loadTrash();}catch(e){toast(e.message,'error');}};
    }
    window.swView=(v)=>{view=v;load();};
    load();
  },

  urls:async()=>{
    async function load(){
      const data=await api('GET','/api/urls');
      document.getElementById('content').innerHTML=`
        <div class="section-header"><div class="section-title">Short URLs</div><button class="btn btn-primary" onclick="document.getElementById('curl-form').style.display=''">+ Shorten URL</button></div>
        <div id="curl-form" style="display:none" class="card mb-24">
          <div class="card-title">New Short URL</div>
          <div class="form-group"><label>Destination URL</label><input type="url" id="url-dest" placeholder="https://example.com/long-url"></div>
          <div class="form-row"><div class="form-group"><label>Custom slug (optional)</label><input type="text" id="url-slug" placeholder="my-link"></div><div class="form-group"><label>Expires in days (optional)</label><input type="number" id="url-exp" placeholder="30"></div></div>
          <div class="flex gap-8"><button class="btn btn-primary" onclick="createUrl()">Create</button><button class="btn btn-ghost" onclick="document.getElementById('curl-form').style.display='none'">Cancel</button></div>
        </div>
        <div class="card" style="padding:0"><div class="table-wrap"><table>
          <thead><tr><th>Short URL</th><th>Destination</th><th>Clicks</th><th>Created</th><th>Expires</th><th>Actions</th></tr></thead>
          <tbody>${data.urls.length?data.urls.map(u=>`<tr><td class="mono" style="color:var(--accent)">${u.short_url}</td><td style="max-width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text2)">${u.destination}</td><td>${fmtNum(u.clicks)}</td><td>${fmtDate(u.created_at)}</td><td>${u.expires_at?fmtDate(u.expires_at):badge('Never','gray')}</td><td><div class="flex gap-8"><button class="icon-btn" onclick="copy('${u.short_url}','URL')" title="Copy">⎘</button><button class="icon-btn" onclick="showUrlQr('${u.slug}','${u.short_url}')" title="QR code">▦</button><button class="icon-btn" style="color:var(--red)" onclick="delUrl('${u.slug}')">🗑</button></div></td></tr>`).join(''):'<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text3)">No short URLs yet</td></tr>'}</tbody>
        </table></div></div>`;
      window.createUrl=async()=>{try{const r=await api('POST','/api/urls',{destination:document.getElementById('url-dest').value,custom_slug:document.getElementById('url-slug').value||undefined,expires_in_days:document.getElementById('url-exp').value||undefined});toast('Created!','success');copy(r.short_url,'URL');load();}catch(e){toast(e.message,'error');}};
      window.delUrl=async(slug)=>{if(!confirm('Delete?'))return;try{await api('DELETE',`/api/urls/${slug}`);toast('Deleted','success');load();}catch(e){toast(e.message,'error');}};
      window.showUrlQr=async(slug,shortUrl)=>{
        try{const d=await api('GET',`/api/urls/${slug}/qr`);showModal('QR code',`<div class="qr-box"><img src="${d.qr}" alt="QR code"><div class="mono" style="font-size:12px">${shortUrl}</div></div>`);}
        catch(e){toast(e.message,'error');}
      };
    }
    load();
  },

  albums:async()=>{
    async function load(){
      const data=await api('GET','/api/albums');
      document.getElementById('content').innerHTML=`
        <div class="section-header"><div class="section-title">Albums</div><button class="btn btn-primary" onclick="mkAlbum()">+ New Album</button></div>
        <div class="album-grid">${data.albums.length?data.albums.map(a=>`<div class="album-card" onclick="viewAlbum('${a.id}')"><div class="album-card-icon">🖼</div><div class="album-card-name">${a.name}</div><div class="album-card-meta">${a.file_count} file${a.file_count===1?'':'s'} · ${a.is_private?'Private':'Public'}</div></div>`).join(''):'<div style="grid-column:1/-1;text-align:center;padding:60px;color:var(--text3)">No albums yet. Create one to group your files into a shareable gallery.</div>'}</div>`;
    }
    window.mkAlbum=()=>{
      showModal('New Album',`<div><div class="form-group"><label>Name</label><input type="text" id="alb-name" placeholder="My screenshots"></div><div class="form-group" style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="alb-private" style="width:auto"><label style="margin:0" for="alb-private">Private (only visible to you)</label></div><button class="btn btn-primary w-full" style="justify-content:center" onclick="doMkAlbum()">Create</button></div>`);
    };
    window.doMkAlbum=async()=>{
      const name=document.getElementById('alb-name').value.trim();
      const is_private=document.getElementById('alb-private').checked;
      if(!name)return toast('Name required','error');
      try{await api('POST','/api/albums',{name,is_private});toast('Album created','success');closeModal();load();}catch(e){toast(e.message,'error');}
    };
    window.viewAlbum=async(id)=>{
      try{
        const d=await api('GET',`/api/albums/${id}`);
        const{album,files:list}=d;
        showModal(album.name,`<div>
          <div class="flex gap-8 mb-16"><input type="text" value="${album.share_url}" readonly style="font-family:var(--mono);font-size:12px"><button class="btn btn-sm" onclick="copy('${album.share_url}','Link')">Copy</button></div>
          <div class="flex gap-8 mb-16">
            <button class="btn btn-sm" onclick="renAlbum('${album.id}')">Rename</button>
            <button class="btn btn-sm" onclick="togAlbumPrivate('${album.id}',${album.is_private})">${album.is_private?'Make public':'Make private'}</button>
            <button class="btn btn-sm btn-danger" onclick="delAlbum('${album.id}')">Delete album</button>
          </div>
          <div class="file-mini-grid">${list.length?list.map(f=>`<div class="file-mini" onclick="window.open('${f.url}','_blank')"><div class="file-icon-cell">${fileIcon(f.mime_type)}</div>${f.original_name}</div>`).join(''):'<div class="hint">No files in this album yet — add files to it from the Files page.</div>'}</div>
        </div>`);
      }catch(e){toast(e.message,'error');}
    };
    window.renAlbum=async(id)=>{
      const name=prompt('New album name:');
      if(!name)return;
      try{await api('PATCH',`/api/albums/${id}`,{name});toast('Renamed','success');closeModal();load();}catch(e){toast(e.message,'error');}
    };
    window.togAlbumPrivate=async(id,cur)=>{
      try{await api('PATCH',`/api/albums/${id}`,{is_private:cur?0:1});toast('Updated','success');closeModal();load();}catch(e){toast(e.message,'error');}
    };
    window.delAlbum=async(id)=>{
      if(!confirm('Delete this album? Files stay, only the album is removed.'))return;
      try{await api('DELETE',`/api/albums/${id}`);toast('Album deleted','success');closeModal();load();}catch(e){toast(e.message,'error');}
    };
    load();
  },

  analytics:async()=>{
    const fd=await api('GET','/api/files?limit=100');
    const tv=fd.files.reduce((s,f)=>s+(f.views||0),0),tdl=fd.files.reduce((s,f)=>s+(f.downloads||0),0);
    const top=[...fd.files].sort((a,b)=>b.views-a.views).slice(0,10);
    const maxV=Math.max(...top.map(f=>f.views),1);
    const chart=top.length?`<div class="bar-chart">${top.map(f=>`<div class="bar-col" title="${f.original_name}: ${f.views}"><div class="bar" style="height:${Math.max(4,Math.round(f.views/maxV*100))}px"></div><div class="bar-label">${f.slug}</div></div>`).join('')}</div>`:'<div style="text-align:center;padding:40px;color:var(--text3)">Upload files to see analytics</div>';
    document.getElementById('content').innerHTML=`
      <div class="stat-grid"><div class="stat-card"><div class="stat-label">Total Views</div><div class="stat-value">${fmtNum(tv)}</div></div><div class="stat-card"><div class="stat-label">Downloads</div><div class="stat-value">${fmtNum(tdl)}</div></div><div class="stat-card"><div class="stat-label">Files</div><div class="stat-value">${fd.pagination?.total||0}</div></div></div>
      <div class="card mb-24"><div class="card-title">Top Files by Views</div>${chart}</div>
      <div class="card"><div class="card-title">File Details</div><div class="table-wrap"><table><thead><tr><th></th><th>File</th><th>Views</th><th>Downloads</th><th>Size</th><th>Uploaded</th></tr></thead><tbody>${top.map(f=>`<tr><td>${fileIcon(f.mime_type)}</td><td><a href="${f.url}" target="_blank" style="color:var(--accent);text-decoration:none">${f.original_name}</a><div class="mono" style="font-size:11px;color:var(--text3)">${f.slug}</div></td><td>${fmtNum(f.views)}</td><td>${fmtNum(f.downloads)}</td><td>${fmtSize(f.size)}</td><td>${fmtDate(f.created_at)}</td></tr>`).join('')}</tbody></table></div></div>`;
  },

  invites:async()=>{
    async function load(){
      const data=await api('GET','/api/invites');
      const bonusNote=data.bonus_bytes?` Each redeemed invite earns you +${fmtSize(data.bonus_bytes)} storage.`:'';
      document.getElementById('content').innerHTML=`
        <div class="section-header"><div class="section-title">Your Invites</div><button class="btn btn-primary" onclick="mkInvite()">+ Generate</button></div>
        <div class="card mb-24" style="padding:16px 20px;display:flex;align-items:center;gap:16px;background:var(--accent-glow);border-color:rgba(108,108,255,0.2)"><div style="font-size:24px">✉</div><div><div style="font-weight:500;margin-bottom:2px">Invite your friends</div><div style="font-size:13px;color:var(--text2)">Share invite codes to grow the community. Max 5 unused invites at a time.${bonusNote}</div></div></div>
        <div class="card" style="padding:0"><div class="table-wrap"><table>
          <thead><tr><th>Code</th><th>Status</th><th>Used By</th><th>Used At</th><th>Expires</th><th>Actions</th></tr></thead>
          <tbody>${data.invites.length?data.invites.map(i=>`<tr><td class="mono" style="letter-spacing:1px">${i.code}</td><td>${i.used_by?badge('Used','gray'):badge('Active','green')}</td><td>${i.used_by_name||'<span style="color:var(--text3)">—</span>'}</td><td>${i.used_at?fmtDate(i.used_at):'<span style="color:var(--text3)">—</span>'}</td><td>${i.expires_at?fmtDate(i.expires_at):badge('Never','gray')}</td><td>${!i.used_by?`<div class="flex gap-8"><button class="icon-btn" onclick="copy('${i.code}','Invite code')">⎘</button><button class="icon-btn" style="color:var(--red)" onclick="delInvite('${i.id}')">🗑</button></div>`:''}</td></tr>`).join(''):'<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text3)">No invites yet</td></tr>'}</tbody>
        </table></div></div>`;
      window.mkInvite=async()=>{try{const r=await api('POST','/api/invites',{});toast('Invite: '+r.invite.code,'success');load();}catch(e){toast(e.message,'error');}};
      window.delInvite=async(id)=>{if(!confirm('Delete?'))return;try{await api('DELETE',`/api/invites/${id}`);toast('Deleted','success');load();}catch(e){toast(e.message,'error');}};
    }
    load();
  },

  sharex:async()=>{
    const me=await api('GET','/api/auth/me');const u=me.user;const host=window.location.origin;
    const sf={Version:'16.0.0',Name:'px.host',DestinationType:'ImageUploader, FileUploader',RequestMethod:'POST',RequestURL:`${host}/upload`,Headers:{'X-Api-Key':u.api_key},Body:'MultipartFormData',FileFormName:'file',URL:'{json:url}',ThumbnailURL:'{json:raw}',ErrorMessage:'{json:error}'};
    const su={Version:'16.0.0',Name:'px.host URL',DestinationType:'URLShortener',RequestMethod:'POST',RequestURL:`${host}/api/urls`,Headers:{'X-Api-Key':u.api_key,'Content-Type':'application/json'},Body:'JSON',Data:'{"destination":"{input}"}',URL:'{json:short_url}',ErrorMessage:'{json:error}'};
    document.getElementById('content').innerHTML=`
      <div class="section-title mb-24">ShareX Configuration</div>
      <div class="two-col">
        <div class="card"><div class="card-title">File Uploader</div><p style="font-size:13px;color:var(--text2);margin-bottom:16px">Upload screenshots and files directly from ShareX.</p><div class="code-box">${JSON.stringify(sf,null,2)}</div><div class="flex mt-16 gap-8"><button class="btn btn-primary" onclick="dlSxc('pxhost-uploader.sxcu',${JSON.stringify(JSON.stringify(sf))})">⬇ Download .sxcu</button><button class="btn" onclick="copy(${JSON.stringify(JSON.stringify(sf,null,2))},'Config')">Copy</button></div></div>
        <div class="card"><div class="card-title">URL Shortener</div><p style="font-size:13px;color:var(--text2);margin-bottom:16px">Shorten URLs from ShareX's right-click menu.</p><div class="code-box">${JSON.stringify(su,null,2)}</div><div class="flex mt-16 gap-8"><button class="btn btn-primary" onclick="dlSxc('pxhost-shortener.sxcu',${JSON.stringify(JSON.stringify(su))})">⬇ Download .sxcu</button><button class="btn" onclick="copy(${JSON.stringify(JSON.stringify(su,null,2))},'Config')">Copy</button></div></div>
      </div>
      <div class="card mt-16"><div class="card-title">Setup Instructions</div><ol style="padding-left:20px;display:flex;flex-direction:column;gap:12px;font-size:13px;color:var(--text2);line-height:1.7"><li>Download ShareX from <a href="https://getsharex.com" target="_blank" style="color:var(--accent)">getsharex.com</a></li><li>Download the File Uploader .sxcu above</li><li>Open it — ShareX imports automatically</li><li>Destinations → Image Uploader → px.host</li><li>Repeat for File Uploader</li><li>Screenshot → uploaded → URL on clipboard ✓</li></ol></div>`;
    window.dlSxc=(fn,json)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));a.download=fn;a.click();};
  },

  settings:async()=>{
    const me=await api('GET','/api/auth/me');const u=me.user;
    document.getElementById('content').innerHTML=`
      <div class="section-title mb-24">Account Settings</div>
      <div class="two-col">
        <div class="card"><div class="card-title">Profile</div><div class="form-group"><label>Username</label><input type="text" value="${u.username}" disabled style="opacity:0.5"></div><div class="form-group"><label>Email</label><input type="text" value="${u.email}" disabled style="opacity:0.5"></div><div class="hint">Contact an admin to change these.</div>
          <div class="form-group" style="display:flex;align-items:center;gap:8px;margin-top:16px"><input type="checkbox" id="s-pubprofile" ${u.profile_public?'checked':''} style="width:auto" onchange="toggleProfilePublic(this.checked)"><label style="margin:0" for="s-pubprofile">Public profile page</label></div>
          <div class="hint">When on, your non-private files are visible at <span class="mono">/profile/${u.username}</span></div>
        </div>
        <div class="card"><div class="card-title">Change Password</div><div class="form-group"><label>Current Password</label><input type="password" id="pw-current" placeholder="••••••••" autocomplete="current-password"></div><div class="form-group"><label>New Password</label><input type="password" id="pw-new" placeholder="min 8 characters" autocomplete="new-password"></div><div class="form-group"><label>Confirm</label><input type="password" id="pw-confirm" placeholder="••••••••" autocomplete="new-password"></div><button class="btn btn-primary" onclick="changePassword()">Update Password</button></div>
      </div>
      <div class="card mt-16"><div class="card-title">Email Verification</div>
        <div class="flex" style="justify-content:space-between">
          <div><div style="font-size:13px;color:var(--text2)">Status: ${u.verified?badge('Verified','green'):badge('Unverified','amber')}</div><div class="hint">${u.verified?'Your email is confirmed.':'Verification isn\'t required on this site right now, but you can still confirm your email below.'}</div></div>
          ${u.verified?'':'<button class="btn btn-primary btn-sm" onclick="settingsResendCode()">Resend code</button>'}
        </div>
        ${u.verified?'':`<div class="form-row mt-16"><div class="form-group" style="margin-bottom:0"><input type="text" id="settings-verify-code" placeholder="123456" maxlength="6" inputmode="numeric" style="letter-spacing:3px;text-align:center"></div><button class="btn btn-primary" onclick="settingsVerifyCode()">Verify</button></div>`}
      </div>
      <div class="card mt-16"><div class="card-title">Two-Factor Authentication</div>
        <div class="flex" style="justify-content:space-between">
          <div><div style="font-size:13px;color:var(--text2)">Status: ${u.totp_enabled?badge('Enabled','green'):badge('Disabled','gray')}</div><div class="hint">Require a 6-digit authenticator code at login.</div></div>
          ${u.totp_enabled?'<button class="btn btn-danger btn-sm" onclick="disable2FA()">Disable</button>':'<button class="btn btn-primary btn-sm" onclick="setup2FA()">Enable 2FA</button>'}
        </div>
      </div>
      <div class="card mt-16"><div class="card-title">Discord Embed</div>
        <div class="hint mb-16">Customize how your file links look when pasted in Discord — the link-preview card, and how your uploads/joins appear in the site's Discord notification feed (if an admin has one configured). Use <span class="mono">{filename}</span>, <span class="mono">{size}</span>, <span class="mono">{uploader}</span> in the title/description. Footer, author link/icon, timestamp, and image style only affect the notification feed, not the link-preview card.</div>
        <div class="form-group" style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="em-enabled" ${u.embed_enabled?'checked':''} style="width:auto" onchange="embedPreview()"><label style="margin:0" for="em-enabled">Use custom embed</label></div>
        <div class="two-col">
          <div>
            <div class="form-group"><label>Title</label><input type="text" id="em-title" maxlength="100" placeholder="${escapeHtmlJs(u.username)}'s upload" value="${escapeHtmlJs(u.embed_title||'')}" oninput="embedPreview()"></div>
            <div class="form-group"><label>Description</label><input type="text" id="em-desc" maxlength="200" placeholder="{filename} — {size}" value="${escapeHtmlJs(u.embed_description||'')}" oninput="embedPreview()"></div>
            <div class="form-row">
              <div class="form-group"><label>Color</label><input type="color" id="em-color" value="${u.embed_color||'#6c6cff'}" style="width:100%;padding:4px;height:38px" oninput="embedPreview()" ${u.embed_random_color?'disabled':''}></div>
              <div class="form-group"><label>Site name</label><input type="text" id="em-sitename" maxlength="50" placeholder="px.host" value="${escapeHtmlJs(u.embed_site_name||'')}" oninput="embedPreview()"></div>
            </div>
            <div class="form-group" style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="em-randomcolor" ${u.embed_random_color?'checked':''} style="width:auto" onchange="document.getElementById('em-color').disabled=this.checked;embedPreview()"><label style="margin:0" for="em-randomcolor">Random color on every view</label></div>
            <div class="form-group"><label>Footer text</label><input type="text" id="em-footer" maxlength="50" placeholder="px.host" value="${escapeHtmlJs(u.embed_footer_text||'')}" oninput="embedPreview()"></div>
            <div class="form-row">
              <div class="form-group"><label>Author link URL</label><input type="text" id="em-authorurl" placeholder="https://..." value="${escapeHtmlJs(u.embed_author_url||'')}" oninput="embedPreview()"></div>
              <div class="form-group"><label>Author icon URL</label><input type="text" id="em-authoricon" placeholder="https://..." value="${escapeHtmlJs(u.embed_author_icon||'')}" oninput="embedPreview()"></div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Upload image style</label><select id="em-imgstyle" onchange="embedPreview()"><option value="thumbnail"${u.embed_image_style!=='large'?' selected':''}>Small thumbnail</option><option value="large"${u.embed_image_style==='large'?' selected':''}>Large image</option></select></div>
              <div class="form-group" style="display:flex;align-items:flex-end;padding-bottom:9px"><div style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="em-timestamp" ${u.embed_show_timestamp!==0?'checked':''} style="width:auto" onchange="embedPreview()"><label style="margin:0" for="em-timestamp">Show timestamp</label></div></div>
            </div>
            <button class="btn btn-primary" onclick="saveEmbed()">Save Embed Settings</button>
          </div>
          <div>
            <label>Preview</label>
            <div id="embed-preview-box"></div>
          </div>
        </div>
      </div>
      <div class="card mt-16"><div class="card-title">API Access</div><div class="form-group"><label>API Key</label><div class="flex gap-8"><input type="text" value="${u.api_key}" readonly style="font-family:var(--mono);font-size:12px"><button class="btn" onclick="copy('${u.api_key}','API key')">Copy</button></div><div class="hint">Use as the X-Api-Key header in API requests.</div></div><button class="btn btn-danger btn-sm" onclick="regenApiKey()">Regenerate API Key</button></div>
      <div class="card mt-16"><div class="card-title">Active Sessions</div><div id="sessions-list"><div class="hint">Loading…</div></div></div>
      <div class="card mt-16" style="border-color:rgba(239,68,68,0.3)"><div class="card-title" style="color:var(--red)">Danger Zone</div><p style="font-size:13px;color:var(--text2);margin-bottom:16px">Permanently delete your account and all files.</p><button class="btn btn-danger" onclick="alert('Contact an admin to delete your account.')">Delete Account</button></div>`;
    window.toggleProfilePublic=async(checked)=>{try{await api('PATCH','/api/auth/profile',{profile_public:checked});toast(checked?'Profile is now public':'Profile is now private','success');}catch(e){toast(e.message,'error');document.getElementById('s-pubprofile').checked=!checked;}};
    window.changePassword=async()=>{
      const current_password=document.getElementById('pw-current').value;
      const new_password=document.getElementById('pw-new').value;
      const confirm=document.getElementById('pw-confirm').value;
      if(!current_password||!new_password) return toast('Fill in all fields','error');
      if(new_password!==confirm) return toast('New passwords do not match','error');
      try{
        await api('PATCH','/api/auth/password',{current_password,new_password});
        toast('Password updated — other devices have been signed out','success');
        document.getElementById('pw-current').value='';
        document.getElementById('pw-new').value='';
        document.getElementById('pw-confirm').value='';
        loadSessions();
      }catch(e){ toast(e.message,'error'); }
    };
    async function loadSessions(){
      try{
        const d=await api('GET','/api/auth/sessions');
        document.getElementById('sessions-list').innerHTML=d.sessions.length?d.sessions.map(s=>`
          <div class="flex-between" style="padding:10px 0;border-bottom:1px solid var(--border)">
            <div>
              <div style="font-size:13px;font-weight:500">${s.ip||'Unknown IP'} ${s.current?badge('This device','accent'):''}</div>
              <div class="hint" style="margin-top:2px">${(s.user_agent||'Unknown device').slice(0,80)} · since ${fmtDate(s.created_at)}</div>
            </div>
            <button class="btn btn-sm btn-danger" onclick="revokeSession('${s.id}')">Revoke</button>
          </div>`).join(''):'<div class="hint">No active sessions</div>';
      }catch(e){ document.getElementById('sessions-list').innerHTML=`<div class="hint">Failed to load: ${e.message}</div>`; }
    }
    window.revokeSession=async(id)=>{
      try{ await api('DELETE',`/api/auth/sessions/${id}`); toast('Session revoked','success'); loadSessions(); }
      catch(e){ toast(e.message,'error'); }
    };
    loadSessions();
    window.embedPreview=()=>{
      const enabled=document.getElementById('em-enabled').checked;
      const randomColor=document.getElementById('em-randomcolor').checked;
      const titleRaw=document.getElementById('em-title').value||`${u.username}'s upload`;
      const descRaw=document.getElementById('em-desc').value||'Shared via px.host — 2.4 MB';
      const color=randomColor?'#'+Math.floor(Math.random()*0xffffff).toString(16).padStart(6,'0'):(document.getElementById('em-color').value||'#6c6cff');
      const siteName=document.getElementById('em-sitename').value||'px.host';
      const footer=document.getElementById('em-footer').value||'px.host';
      const showTimestamp=document.getElementById('em-timestamp').checked;
      const imgStyle=document.getElementById('em-imgstyle').value;
      const authorIcon=document.getElementById('em-authoricon').value;
      const vars={filename:'example.png',size:'2.4 MB',uploader:u.username};
      const title=escapeHtmlJs(applyEmbedTemplateJs(titleRaw,vars));
      const desc=escapeHtmlJs(applyEmbedTemplateJs(descRaw,vars));
      const thumbHtml=enabled&&imgStyle==='thumbnail'?'<div class="discord-embed-thumb">🖼</div>':'';
      const iconHtml=enabled&&authorIcon?`<img class="discord-embed-icon" src="${escapeHtmlJs(authorIcon)}">`:'';
      document.getElementById('embed-preview-box').innerHTML=`
        <div class="discord-embed" style="border-left-color:${enabled?color:'#6c6cff'}">
          <div class="discord-embed-body">
            <div class="discord-embed-site">${iconHtml}${escapeHtmlJs(enabled?siteName:'px.host')}</div>
            <div class="discord-embed-title">${enabled?title:'example.png'}</div>
            <div class="discord-embed-desc">${enabled?desc:'Shared via px.host — 2.4 MB'}</div>
            ${enabled&&imgStyle==='large'?'<div class="discord-embed-largeimg">🖼 large image</div>':''}
            ${(!enabled||showTimestamp)?`<div class="discord-embed-footer">${escapeHtmlJs(enabled?footer:'px.host')} • Today</div>`:''}
          </div>
          ${thumbHtml}
        </div>`;
    };
    window.saveEmbed=async()=>{
      try{
        await api('PATCH','/api/auth/profile',{
          embed_enabled:document.getElementById('em-enabled').checked,
          embed_title:document.getElementById('em-title').value,
          embed_description:document.getElementById('em-desc').value,
          embed_color:document.getElementById('em-color').value,
          embed_site_name:document.getElementById('em-sitename').value,
          embed_random_color:document.getElementById('em-randomcolor').checked,
          embed_footer_text:document.getElementById('em-footer').value,
          embed_author_url:document.getElementById('em-authorurl').value,
          embed_author_icon:document.getElementById('em-authoricon').value,
          embed_image_style:document.getElementById('em-imgstyle').value,
          embed_show_timestamp:document.getElementById('em-timestamp').checked,
        });
        toast('Embed settings saved','success');
      }catch(e){ toast(e.message,'error'); }
    };
    embedPreview();
    window.settingsVerifyCode=async()=>{
      const code=document.getElementById('settings-verify-code').value.trim();
      if (!code) return toast('Enter the code first','error');
      try{ const r=await api('POST','/api/auth/verify-email',{code}); currentUser.verified=1; renderVerifyBanner(); toast('Email verified!','success'); navigate('settings'); }
      catch(e){ toast(e.message,'error'); }
    };
    window.settingsResendCode=async()=>{
      try{ const r=await api('POST','/api/auth/resend-verification',{}); toast(r.emailed?'Code resent — check your email':'Code regenerated — check the server console (no email configured)','info'); }
      catch(e){ toast(e.message,'error'); }
    };
    window.setup2FA=async()=>{
      try{
        const d=await api('POST','/api/auth/2fa/setup',{});
        showModal('Enable Two-Factor Authentication',`<div class="qr-box">
          <img src="${d.qr}" alt="2FA QR code">
          <div class="hint">Scan with your authenticator app, or enter the key manually:</div>
          <div class="code-box" style="width:100%;text-align:center">${d.secret}</div>
          <div class="form-group w-full"><label>Enter the 6-digit code to confirm</label><input type="text" id="tfa-confirm-code" placeholder="123456" maxlength="6" style="text-align:center;letter-spacing:4px"></div>
          <button class="btn btn-primary w-full" style="justify-content:center" onclick="confirm2FA()">Verify & Enable</button>
        </div>`);
      }catch(e){toast(e.message,'error');}
    };
    window.confirm2FA=async()=>{
      const code=document.getElementById('tfa-confirm-code').value.trim();
      try{await api('POST','/api/auth/2fa/verify',{code});toast('2FA enabled','success');closeModal();navigate('settings');}
      catch(e){toast(e.message,'error');}
    };
    window.disable2FA=async()=>{
      const code=prompt('Enter your current 6-digit code to disable 2FA:');
      if(!code)return;
      try{await api('POST','/api/auth/2fa/disable',{code});toast('2FA disabled','success');navigate('settings');}
      catch(e){toast(e.message,'error');}
    };
  },

  admin:async()=>{
    if(!currentUser||!['admin','mod'].includes(currentUser.role)){
      document.getElementById('content').innerHTML='<div style="text-align:center;padding:80px;color:var(--text3)">Access denied</div>';
      return;
    }
    let tab='overview';
    const tabLabels={'invite-tree':'Invite Tree','ip-bans':'IP Bans','ip-logs':'IP Logs','audit-log':'Audit Log'};
    const tabs=['overview','users','files','invites','leaderboard',...(currentUser.role==='admin'?['invite-tree']:[]),'ip-bans','ip-logs',...(currentUser.role==='admin'?['audit-log']:[]),'settings'];
    function tabBar(){return`<div class="tab-bar">${tabs.map(t=>`<button class="tab-btn${tab===t?' active':''}" onclick="sw('${t}')">${tabLabels[t]||t.charAt(0).toUpperCase()+t.slice(1)}</button>`).join('')}</div>`;}
    window.sw=(t)=>{tab=t;go();};
    async function go(){
      if(tab==='overview')await ov();
      else if(tab==='users')await au();
      else if(tab==='files')await af();
      else if(tab==='invites')await ai();
      else if(tab==='leaderboard')await lb();
      else if(tab==='invite-tree')await at();
      else if(tab==='ip-bans')await ib();
      else if(tab==='ip-logs')await il();
      else if(tab==='audit-log')await al_();
      else if(tab==='settings')await as_();
    }

    async function ov(){
      const d=await api('GET','/api/admin/stats');
      const{stats,charts,topFiles,recentActivity}=d;
      const maxV=charts.viewsByDay.length?Math.max(...charts.viewsByDay.map(d=>d.views),1):1;
      const chart=charts.viewsByDay.length?`<div class="bar-chart">${charts.viewsByDay.map(d=>`<div class="bar-col" title="${d.day}: ${d.views}"><div class="bar" style="height:${Math.max(4,Math.round(d.views/maxV*100))}px"></div><div class="bar-label">${d.day.slice(5)}</div></div>`).join('')}</div>`:'<div style="color:var(--text3);text-align:center;padding:32px">No data yet</div>';
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="stat-grid"><div class="stat-card"><div class="stat-label">Users</div><div class="stat-value">${stats.totalUsers}</div></div><div class="stat-card"><div class="stat-label">Files</div><div class="stat-value">${fmtNum(stats.totalFiles)}</div></div><div class="stat-card"><div class="stat-label">Storage</div><div class="stat-value">${stats.formattedSize}</div></div><div class="stat-card"><div class="stat-label">Views Today</div><div class="stat-value">${fmtNum(stats.viewsToday)}</div></div><div class="stat-card"><div class="stat-label">All Views</div><div class="stat-value">${fmtNum(stats.viewsAll)}</div></div><div class="stat-card"><div class="stat-label">Short URLs</div><div class="stat-value">${stats.totalUrls}</div></div></div>
        <div class="two-col"><div class="card"><div class="card-title">Views — last 14 days</div>${chart}</div><div class="card"><div class="card-title">Recent Uploads</div>${recentActivity.slice(0,6).map(a=>`<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)"><div class="mono" style="color:var(--accent);font-size:11px">${a.slug}</div><div style="flex:1;font-size:12px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${a.original_name}</div><div style="font-size:11px;color:var(--text3)">${a.username}</div></div>`).join('')||'<div style="color:var(--text3);text-align:center;padding:20px">No uploads</div>'}</div></div>`;
    }

    async function au(page=1,search=''){
      const d=await api('GET',`/api/admin/users?page=${page}&q=${encodeURIComponent(search)}`);
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-header"><div class="section-title">Users <span style="font-size:14px;font-weight:400;color:var(--text2)">(${d.total})</span></div><input type="text" placeholder="Search…" style="width:200px" value="${search}" id="usrSearch"></div>
        <div class="card" style="padding:0"><div class="table-wrap"><table><thead><tr><th>Username</th><th>Email</th><th>Role</th><th>IP</th><th>Storage</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead><tbody>${d.users.map(u=>`<tr><td style="font-weight:500;color:var(--text)">${u.username}</td><td style="color:var(--text2)">${u.email}</td><td>${roleBadge(u.role)}</td><td class="mono" style="font-size:11px">${u.registration_ip||'—'}</td><td>${u.storage_used_fmt}/${u.storage_limit_fmt}</td><td><div class="flex gap-8">${u.banned?badge('Banned','red'):badge('Active','green')}${u.verified?'':badge('Unverified','amber')}</div></td><td>${fmtDate(u.created_at)}</td><td><div class="flex gap-8">${currentUser.role==='admin'?`${u.banned?`<button class="btn btn-sm btn-success" onclick="uUnban('${u.id}')">Unban</button>`:`<button class="btn btn-sm btn-danger" onclick="uBan('${u.id}','${u.username}',${u.registration_ip?`'${u.registration_ip}'`:'null'})">Ban</button>`}<select onchange="uRole('${u.id}',this.value)" style="width:auto;padding:4px 8px;font-size:12px">${['user','mod','admin'].map(r=>`<option value="${r}"${u.role===r?' selected':''}>${r}</option>`).join('')}</select>`:''}</div></td></tr>`).join('')||'<tr><td colspan="8" style="text-align:center;padding:40px;color:var(--text3)">No users</td></tr>'}</tbody></table></div></div>
        <div class="pagination"><button class="page-btn" onclick="auPage(${page-1})" ${page<=1?'disabled':''}>←</button><span style="font-size:13px;color:var(--text2)">Page ${page} of ${d.pages||1}</span><button class="page-btn" onclick="auPage(${page+1})" ${page>=d.pages?'disabled':''}>→</button></div>`;
      document.getElementById('usrSearch').oninput=(e)=>au(1,e.target.value);
      window.auPage=(p)=>au(p,search);
      window.uBan=(id,username,ip)=>{
        showModal('Ban '+username,`<div>
          <div class="form-group"><label>Reason</label><input type="text" id="ban-reason" placeholder="Reason for ban"></div>
          ${ip?`<div class="form-group" style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="ban-ip" style="width:auto"><label style="margin:0" for="ban-ip">Also ban their IP (${ip}) — blocks all traffic from that network</label></div>`:'<div class="hint">No registration IP on file for this account.</div>'}
          <button class="btn btn-danger w-full" style="justify-content:center" onclick="doUBan('${id}')">Ban</button>
        </div>`);
      };
      window.doUBan=async(id)=>{
        const reason=document.getElementById('ban-reason').value;
        const banIp=document.getElementById('ban-ip')?.checked||false;
        try{const r=await api('POST',`/api/admin/users/${id}/ban`,{reason,ban_ip:banIp});toast(r.ip_banned?'Banned + IP banned':'Banned','success');closeModal();au(page,search);}catch(e){toast(e.message,'error');}
      };
      window.uUnban=async(id)=>{try{await api('POST',`/api/admin/users/${id}/unban`);toast('Unbanned','success');au(page,search);}catch(e){toast(e.message,'error');}};
      window.uRole=async(id,role)=>{try{await api('PATCH',`/api/admin/users/${id}`,{role});toast('Role updated','success');}catch(e){toast(e.message,'error');}};
    }

    async function af(page=1,search=''){
      const d=await api('GET',`/api/admin/files?page=${page}&q=${encodeURIComponent(search)}`);
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-header"><div class="section-title">All Files <span style="font-size:14px;font-weight:400;color:var(--text2)">(${d.total})</span></div><input type="text" placeholder="Search…" style="width:200px" value="${search}" id="afSearch"></div>
        <div class="card" style="padding:0"><div class="table-wrap"><table><thead><tr><th></th><th>File</th><th>Uploader</th><th>Size</th><th>Views</th><th>Uploaded</th><th>Actions</th></tr></thead><tbody>${d.files.map(f=>`<tr><td>${fileIcon(f.mime_type)}</td><td><a href="/f/${f.slug}" target="_blank" style="color:var(--accent);text-decoration:none;display:block;max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${f.original_name}</a><div class="mono" style="font-size:11px;color:var(--text3)">${f.slug}</div></td><td>${f.username||'—'}</td><td>${f.size_fmt}</td><td>${fmtNum(f.views)}</td><td>${fmtDate(f.created_at)}</td><td><button class="btn btn-sm btn-danger" onclick="afDel('${f.id}')">Delete</button></td></tr>`).join('')||'<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text3)">No files</td></tr>'}</tbody></table></div></div>
        <div class="pagination"><button class="page-btn" onclick="afPage(${page-1})" ${page<=1?'disabled':''}>←</button><span style="font-size:13px;color:var(--text2)">Page ${page} of ${d.pages||1}</span><button class="page-btn" onclick="afPage(${page+1})" ${page>=d.pages?'disabled':''}>→</button></div>`;
      document.getElementById('afSearch').oninput=(e)=>af(1,e.target.value);
      window.afPage=(p)=>af(p,search);
      window.afDel=async(id)=>{if(!confirm('Delete permanently?'))return;try{await api('DELETE',`/api/admin/files/${id}`);toast('Deleted','success');af(page,search);}catch(e){toast(e.message,'error');}};
    }

    async function ai(){
      const d=await api('GET','/api/admin/invites');
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-header"><div class="section-title">All Invites</div>${currentUser.role==='admin'?'<button class="btn btn-primary" onclick="genInv()">+ Generate</button>':''}</div>
        <div class="card" style="padding:0"><div class="table-wrap"><table><thead><tr><th>Code</th><th>Created By</th><th>Used By</th><th>Used At</th><th>Created</th><th>Status</th></tr></thead><tbody>${d.invites.map(i=>`<tr><td class="mono" style="letter-spacing:1px">${i.code}</td><td>${i.creator_name||'—'}</td><td>${i.used_by_name||'<span style="color:var(--text3)">—</span>'}</td><td>${i.used_at?fmtDate(i.used_at):'<span style="color:var(--text3)">—</span>'}</td><td>${fmtDate(i.created_at)}</td><td>${i.used_by?badge('Used','gray'):badge('Active','green')}</td></tr>`).join('')||'<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text3)">No invites</td></tr>'}</tbody></table></div></div>`;
      window.genInv=async()=>{const c=prompt('How many? (max 50)','5');if(!c)return;try{const r=await api('POST','/api/admin/invites',{count:parseInt(c)});toast(`${r.invites.length} created`,'success');ai();}catch(e){toast(e.message,'error');}};
    }

    async function lb(){
      const d=await api('GET','/api/admin/leaderboard');
      const rows=d.leaderboard||[];
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-header"><div class="section-title">Invite Leaderboard</div><div style="font-size:13px;color:var(--text2)">Ranked by redeemed invites</div></div>
        <div class="card">${rows.length?rows.map((u,i)=>`<div class="lb-row"><div class="lb-rank${i<3?' top':''}">${i+1}</div><div class="avatar" style="width:26px;height:26px;font-size:11px;flex-shrink:0">${u.username[0].toUpperCase()}</div><div style="flex:1"><span style="font-weight:500;font-size:13px">${u.username}</span> ${roleBadge(u.role)}</div><div style="text-align:right"><div style="font-size:14px;font-weight:600">${u.invites_used} invite${u.invites_used===1?'':'s'}</div><div style="font-size:11px;color:var(--text3)">${u.network_size} in network</div></div></div>`).join(''):'<div style="text-align:center;padding:40px;color:var(--text3)">No redeemed invites yet</div>'}</div>`;
    }

    async function at(){
      const d=await api('GET','/api/admin/invite-tree');
      const flat=d.tree||[];
      const byId=Object.fromEntries(flat.map(n=>[n.id,{...n,children:[]}]));
      const roots=[];
      for(const n of flat){
        const node=byId[n.id];
        if(n.invited_by&&byId[n.invited_by])byId[n.invited_by].children.push(node);
        else roots.push(node);
      }
      function rNode(n,isRoot){
        const kids=n.children.length?`<div class="tree-children">${n.children.map(c=>rNode(c,false)).join('')}</div>`:'';
        return`<div class="${isRoot?'tree-root':'tree-node'}"><div class="tree-card">${isRoot?'':'<span class="tree-connector">└─</span>'}<div class="avatar" style="width:24px;height:24px;font-size:10px;flex-shrink:0">${n.username[0].toUpperCase()}</div><span style="font-weight:500;font-size:13px">${n.username}</span>${roleBadge(n.role)}${n.banned?badge('Banned','red'):''}<span style="font-size:11px;color:var(--text3);margin-left:auto">${fmtDate(n.created_at)}</span></div>${kids}</div>`;
      }
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-header"><div class="section-title">Invite Tree</div><div style="font-size:13px;color:var(--text2)">${flat.length} users total</div></div>
        <div class="card"><div class="card-title">Who invited who</div>${roots.length?roots.map(n=>rNode(n,true)).join(''):'<div style="text-align:center;padding:40px;color:var(--text3)">No users yet</div>'}</div>`;
    }

    async function ib(){
      const d=await api('GET','/api/admin/ip-bans');
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-header"><div class="section-title">IP Bans</div>${currentUser.role==='admin'?'<button class="btn btn-primary" onclick="mkIpBan()">+ Ban IP</button>':''}</div>
        <div class="card" style="padding:0"><div class="table-wrap"><table><thead><tr><th>IP</th><th>Reason</th><th>Banned By</th><th>Date</th>${currentUser.role==='admin'?'<th>Actions</th>':''}</tr></thead><tbody>${d.bans.length?d.bans.map(b=>`<tr><td class="mono">${b.ip}</td><td style="color:var(--text2)">${b.reason||'<span style="color:var(--text3)">—</span>'}</td><td>${b.banned_by_name||'<span style="color:var(--text3)">—</span>'}</td><td>${fmtDate(b.created_at)}</td>${currentUser.role==='admin'?`<td><button class="btn btn-sm btn-success" onclick="unbanIp('${b.ip}')">Unban</button></td>`:''}</tr>`).join(''):`<tr><td colspan="${currentUser.role==='admin'?5:4}" style="text-align:center;padding:40px;color:var(--text3)">No banned IPs</td></tr>`}</tbody></table></div></div>`;
      window.mkIpBan=()=>{
        showModal('Ban an IP address',`<div>
          <div class="form-group"><label>IP address</label><input type="text" id="nib-ip" placeholder="203.0.113.42"></div>
          <div class="form-group"><label>Reason</label><input type="text" id="nib-reason" placeholder="Optional"></div>
          <button class="btn btn-danger w-full" style="justify-content:center" onclick="doMkIpBan()">Ban</button>
        </div>`);
      };
      window.doMkIpBan=async()=>{
        const ip=document.getElementById('nib-ip').value.trim();
        const reason=document.getElementById('nib-reason').value;
        if(!ip)return toast('IP address required','error');
        try{await api('POST','/api/admin/ip-bans',{ip,reason});toast('IP banned','success');closeModal();ib();}catch(e){toast(e.message,'error');}
      };
      window.unbanIp=async(ip)=>{try{await api('DELETE',`/api/admin/ip-bans/${encodeURIComponent(ip)}`);toast('IP unbanned','success');ib();}catch(e){toast(e.message,'error');}};
    }

    async function il(){
      const d=await api('GET','/api/admin/ip-logs');
      const eventBadge=(e)=>({register:badge('Register','green'),login:badge('Login','accent'),login_failed:badge('Failed','red'),register_blocked:badge('Blocked','amber')}[e]||badge(e,'gray'));
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-title mb-24">IP Activity</div>
        ${d.duplicates.length?`<div class="card mb-24"><div class="card-title">Multiple accounts from the same IP</div><div class="table-wrap"><table><thead><tr><th>IP</th><th>Accounts</th><th>Usernames</th>${currentUser.role==='admin'?'<th>Actions</th>':''}</tr></thead><tbody>${d.duplicates.map(row=>`<tr><td class="mono">${row.ip}</td><td>${row.n}</td><td style="color:var(--text2)">${row.usernames}</td>${currentUser.role==='admin'?`<td><button class="btn btn-sm btn-danger" onclick="banDupIp('${row.ip}')">Ban IP</button></td>`:''}</tr>`).join('')}</tbody></table></div></div>`:''}
        <div class="card"><div class="card-title">Recent Registrations & Logins</div><div class="table-wrap"><table><thead><tr><th>Event</th><th>User</th><th>IP</th><th>Detail</th><th>Time</th></tr></thead><tbody>${d.log.length?d.log.map(l=>`<tr><td>${eventBadge(l.event)}</td><td>${l.username||'<span style="color:var(--text3)">—</span>'}</td><td class="mono" style="font-size:11px">${l.ip||'—'}</td><td style="color:var(--text2);font-size:12px">${l.detail||''}</td><td>${fmtDate(l.created_at)}</td></tr>`).join(''):'<tr><td colspan="5" style="text-align:center;padding:40px;color:var(--text3)">No activity logged yet</td></tr>'}</tbody></table></div></div>`;
      window.banDupIp=async(ip)=>{const reason=prompt('Reason for banning '+ip+':');if(reason===null)return;try{await api('POST','/api/admin/ip-bans',{ip,reason});toast('IP banned','success');il();}catch(e){toast(e.message,'error');}};
    }

    async function al_(page=1){
      const d=await api('GET',`/api/admin/audit-log?page=${page}`);
      const actionBadge=(a)=>{const map={user_ban:'red',user_unban:'green',user_delete:'red',user_update:'accent',file_delete:'red',settings_update:'amber',ip_ban:'red',ip_unban:'green'};return badge(a.replace('_',' '),map[a]||'gray');};
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-header"><div class="section-title">Audit Log</div><div style="font-size:13px;color:var(--text2)">${d.total} entries</div></div>
        <div class="card" style="padding:0"><div class="table-wrap"><table><thead><tr><th>Action</th><th>By</th><th>Target</th><th>Detail</th><th>Time</th></tr></thead><tbody>${d.log.length?d.log.map(l=>`<tr><td>${actionBadge(l.action)}</td><td>${l.actor_name||'<span style="color:var(--text3)">—</span>'}</td><td class="mono" style="font-size:11px">${l.target_type?`${l.target_type}:${(l.target_id||'').slice(0,8)}`:'—'}</td><td style="color:var(--text2);font-size:12px;max-width:320px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${l.detail||''}</td><td>${fmtDate(l.created_at)}</td></tr>`).join(''):'<tr><td colspan="5" style="text-align:center;padding:40px;color:var(--text3)">No admin actions logged yet</td></tr>'}</tbody></table></div></div>
        <div class="pagination"><button class="page-btn" onclick="al_(${page-1})" ${page<=1?'disabled':''}>←</button><span style="font-size:13px;color:var(--text2)">Page ${page} of ${d.pages||1}</span><button class="page-btn" onclick="al_(${page+1})" ${page>=d.pages?'disabled':''}>→</button></div>`;
    }
    window.al_=al_;

    async function as_(){
      const d=await api('GET','/api/admin/settings');const s=d.settings;
      document.getElementById('content').innerHTML=tabBar()+`
        <div class="section-title mb-24">Site Settings</div>
        <div class="two-col">
          <div class="card"><div class="card-title">General</div><div class="form-group"><label>Site Name</label><input type="text" id="s-name" value="${s.site_name||''}"></div><div class="form-group"><label>Max File Size (bytes)</label><input type="number" id="s-maxsize" value="${s.max_file_size||104857600}"><div class="hint">100 MB = 104857600</div></div><div class="form-group"><label>Allowed MIME Types</label><input type="text" id="s-types" value="${s.allowed_types||'*'}"><div class="hint">* = all, or: image/*,video/*</div></div></div>
          <div class="card"><div class="card-title">Access Control</div><div class="form-group"><label>Default Storage Limit (bytes)</label><input type="number" id="s-storage" value="${s.default_storage_limit||5368709120}"><div class="hint">Applied to new accounts on registration. 5 GB = 5368709120</div></div><div class="hint" style="margin-bottom:16px">This site is invite-only — every account (besides the first, who becomes admin) must register with a valid invite code. There is no bypass.</div><div class="form-group" style="display:flex;align-items:center;gap:10px"><input type="checkbox" id="s-emailverify" ${s.require_email_verification!=='false'?'checked':''} style="width:auto"><label style="margin:0" for="s-emailverify">Require email verification — unverified accounts can't use the site at all beyond verifying and logging out</label></div><div class="form-group" style="display:flex;align-items:center;gap:10px;padding:12px;background:var(--red-dim);border-radius:var(--r)"><input type="checkbox" id="s-maint" ${s.maintenance==='true'?'checked':''} style="width:auto"><label style="margin:0;color:var(--red)" for="s-maint">⚠ Maintenance mode (blocks all visitors)</label></div></div>
        </div>
        <div class="two-col mt-16">
          <div class="card"><div class="card-title">Referrals & Trash</div><div class="form-group"><label>Referral Storage Bonus (bytes)</label><input type="number" id="s-refbonus" value="${s.referral_bonus_bytes||0}"><div class="hint">Awarded to the inviter each time their invite is redeemed. 1 GB = 1073741824</div></div><div class="form-group"><label>Trash Retention (days)</label><input type="number" id="s-trashdays" value="${s.trash_retention_days||30}"><div class="hint">Trashed files are permanently purged after this many days.</div></div></div>
          <div class="card"><div class="card-title">Discord Webhook</div><div class="form-group"><label>Webhook URL</label><input type="text" id="s-webhook" value="${s.discord_webhook_url||''}" placeholder="https://discord.com/api/webhooks/..."><div class="hint">Posts a message on new signups and uploads. Leave empty to disable.</div></div><button class="btn btn-sm" onclick="testWebhook()">Send test message</button></div>
        </div>
        <div class="card mt-16"><div class="card-title">Virus Scanning</div><div class="hint mb-16">Scans uploads against a ClamAV daemon (clamd) — install and run ClamAV separately, this only connects to it. Uploads are allowed through unscanned if the scanner is unreachable, unless "Required" is on.</div>
          <div class="form-group" style="display:flex;align-items:center;gap:10px"><input type="checkbox" id="s-vsenabled" ${s.virus_scan_enabled==='true'?'checked':''} style="width:auto"><label style="margin:0" for="s-vsenabled">Scan uploads with ClamAV</label></div>
          <div class="form-group" style="display:flex;align-items:center;gap:10px"><input type="checkbox" id="s-vsrequired" ${s.virus_scan_required==='true'?'checked':''} style="width:auto"><label style="margin:0" for="s-vsrequired">Required — reject uploads if the scanner is unreachable</label></div>
          <div class="form-row"><div class="form-group"><label>ClamAV Host</label><input type="text" id="s-vshost" value="${s.clamav_host||'127.0.0.1'}"></div><div class="form-group"><label>ClamAV Port</label><input type="number" id="s-vsport" value="${s.clamav_port||3310}"></div></div>
        </div>
        <div class="mt-16"><button class="btn btn-primary" onclick="saveSett()">Save Settings</button></div>`;
      window.saveSett=async()=>{try{await api('PATCH','/api/admin/settings',{site_name:document.getElementById('s-name').value,max_file_size:document.getElementById('s-maxsize').value,allowed_types:document.getElementById('s-types').value,default_storage_limit:document.getElementById('s-storage').value,maintenance:document.getElementById('s-maint').checked?'true':'false',require_email_verification:document.getElementById('s-emailverify').checked?'true':'false',referral_bonus_bytes:document.getElementById('s-refbonus').value,trash_retention_days:document.getElementById('s-trashdays').value,discord_webhook_url:document.getElementById('s-webhook').value,virus_scan_enabled:document.getElementById('s-vsenabled').checked?'true':'false',virus_scan_required:document.getElementById('s-vsrequired').checked?'true':'false',clamav_host:document.getElementById('s-vshost').value,clamav_port:document.getElementById('s-vsport').value});toast('Saved','success');}catch(e){toast(e.message,'error');}};
      window.testWebhook=async()=>{try{await api('POST','/api/admin/settings/test-webhook',{});toast('Test message sent','success');}catch(e){toast(e.message,'error');}};
    }

    go();
  },
};

// Unverified accounts can't reach anything else on the site (server-enforced —
// this page is just the honest reflection of that in the UI, not the gate
// itself). Needs nothing beyond the 4 endpoints the server still allows for
// an unverified session: me, logout, verify-email, resend-verification.
PAGES['verify-required'] = async () => {
  document.getElementById('content').innerHTML = `
    <div style="max-width:440px;margin:60px auto;text-align:center">
      <div style="font-size:40px;margin-bottom:16px">✉</div>
      <div class="section-title" style="margin-bottom:8px">Verify your email</div>
      <p style="color:var(--text2);font-size:14px;margin-bottom:24px">We sent a 6-digit code to <strong>${currentUser.email}</strong>. Nothing else on px.host works until it's confirmed — uploads, invites, settings, everything.</p>
      <div class="card">
        <div class="form-group"><input type="text" id="vr-code" placeholder="123456" maxlength="6" inputmode="numeric" style="text-align:center;letter-spacing:4px;font-size:18px"></div>
        <button class="btn btn-primary w-full" style="justify-content:center" onclick="vrVerify()">Verify</button>
        <button class="btn btn-ghost w-full mt-16" style="justify-content:center" onclick="vrResend()">Resend code</button>
      </div>
    </div>`;
  window.vrVerify = async () => {
    const code = document.getElementById('vr-code').value.trim();
    if (!code) return toast('Enter the code first', 'error');
    try {
      await api('POST', '/api/auth/verify-email', { code });
      currentUser.verified = 1;
      toast('Email verified!', 'success');
      applyVerificationLock();
      navigate('dashboard');
    } catch (e) { toast(e.message, 'error'); }
  };
  window.vrResend = async () => {
    try {
      const r = await api('POST', '/api/auth/resend-verification', {});
      toast(r.emailed ? 'Code resent — check your email' : 'Code regenerated — check the server console (no email configured)', 'info');
    } catch (e) { toast(e.message, 'error'); }
  };
};

init();
