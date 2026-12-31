const $ = (s) => document.querySelector(s);
const money = (n) => "TZS " + Number(n || 0).toLocaleString("en-TZ", { maximumFractionDigits: 0 });
let products = [], cart = {}, activeCategory = "All", currentAdmin = null, lastOrderCount = null;

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
function message(el, text, error = false) {
  el.innerHTML = `<div class="message ${error ? "error" : "success"}">${escapeHtml(text)}</div>`;
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
function productImage(p) {
  return p.image_url ? p.image_url : "https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=600";
}
async function loadProducts() {
  products = await api("/api/products");
  renderCategories(); renderProducts(); renderCart();
}
function renderCategories() {
  const cats = ["All", ...new Set(products.map(p => p.category))];
  $("#categories").innerHTML = cats.map(c => `<button class="category ${activeCategory===c?"active":""}" data-category="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("");
  $("#categories").querySelectorAll("button").forEach(b => b.onclick = () => { activeCategory=b.dataset.category; renderCategories(); renderProducts(); });
}
function renderProducts() {
  const q = ($("#search").value || "").toLowerCase();
  const list = products.filter(p => (activeCategory==="All" || p.category===activeCategory) && `${p.name} ${p.description}`.toLowerCase().includes(q));
  $("#products").innerHTML = list.length ? list.map(p => `<article class="product"><img src="${escapeHtml(productImage(p))}" alt="${escapeHtml(p.name)}" loading="lazy"><div class="product-info"><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(p.description || p.category)}</p><div class="product-bottom"><span class="price">${money(p.price)}</span><button class="btn btn-primary small-btn" data-add="${p.id}">Add +</button></div></div></article>`).join("") : "<p>No products found. Please check again later.</p>";
  $("#products").querySelectorAll("[data-add]").forEach(b => b.onclick = () => { const id=Number(b.dataset.add); cart[id]=(cart[id]||0)+1; renderCart(); });
}
function renderCart() {
  const entries = Object.entries(cart).filter(([,q])=>q>0).map(([id,q])=>({p:products.find(p=>p.id===Number(id)),q})).filter(x=>x.p);
  if (!entries.length) { $("#cart").innerHTML='<p class="muted">Your cart is empty. Add something from the menu.</p>'; return; }
  const total=entries.reduce((s,x)=>s+Number(x.p.price)*x.q,0);
  $("#cart").innerHTML=entries.map(({p,q})=>`<div class="cart-row"><div><strong>${escapeHtml(p.name)}</strong><br><span class="muted">${money(p.price)} each</span></div><div class="qty"><button data-dec="${p.id}">−</button>${q}<button data-inc="${p.id}">+</button></div><strong>${money(Number(p.price)*q)}</strong></div>`).join("")+`<div class="cart-total"><span>Total</span><span>${money(total)}</span></div>`;
  $("#cart").querySelectorAll("[data-dec]").forEach(b=>b.onclick=()=>{const id=b.dataset.dec;cart[id]--;if(cart[id]<=0)delete cart[id];renderCart();});
  $("#cart").querySelectorAll("[data-inc]").forEach(b=>b.onclick=()=>{const id=b.dataset.inc;cart[id]++;renderCart();});
}
$("#search").addEventListener("input",renderProducts);
$("#checkout").addEventListener("submit",async e=>{
  e.preventDefault();
  const items=Object.entries(cart).map(([productId,quantity])=>({productId:Number(productId),quantity}));
  if(!items.length){message($("#checkoutMessage"),"Please add at least one product.",true);return;}
  const form=Object.fromEntries(new FormData(e.target));
  try{
    const result=await api("/api/orders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...form,items})});
    cart={};renderCart();e.target.reset();
    message($("#checkoutMessage"),`Order sent! Your order code is ${result.order.order_code}. Keep this code to track your order.`);
  }catch(err){message($("#checkoutMessage"),err.message,true);}
});
$("#trackForm").addEventListener("submit",async e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(e.target));
  try{const o=await api("/api/orders/track",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
    $("#trackResult").innerHTML=`<div class="track-result"><strong>${escapeHtml(o.order_code)}</strong> <span class="status ${o.status}">${escapeHtml(o.status.replaceAll("_"," "))}</span><p>${escapeHtml(o.customer_name)} · ${money(o.total)}</p><p>${o.items.map(i=>`${escapeHtml(i.product_name)} × ${i.quantity}`).join(", ")}</p><p><strong>Admin feedback:</strong> ${escapeHtml(o.admin_feedback||"No update yet.")}</p></div>`;
  }catch(err){$("#trackResult").innerHTML=`<div class="message error">${escapeHtml(err.message)}</div>`;}
});
$("#adminOpen").onclick=()=>{$("#adminModal").classList.remove("hidden");checkSession();};
$("#adminClose").onclick=()=>$("#adminModal").classList.add("hidden");
$("#adminModal").addEventListener("click",e=>{if(e.target.id==="adminModal")$("#adminModal").classList.add("hidden");});
$("#loginForm").addEventListener("submit",async e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(e.target));
  try{const result=await api("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});currentAdmin=result.admin;showAdmin();await refreshDashboard();}
  catch(err){message($("#loginMessage"),err.message,true);}
});
async function checkSession(){try{const r=await api("/api/admin/me");if(r.admin){currentAdmin=r.admin;showAdmin();await refreshDashboard();}}catch{}}
function showAdmin(){
  $("#loginPanel").classList.add("hidden");$("#adminPanel").classList.remove("hidden");
  $("#adminWelcome").textContent=`Signed in as ${currentAdmin.name} · ${currentAdmin.role.replace("_"," ")}`;
  document.querySelectorAll(".super-only").forEach(el=>el.classList.toggle("hidden",currentAdmin.role!=="super_admin"));
}
$("#logout").onclick=async()=>{await api("/api/admin/logout",{method:"POST"});currentAdmin=null;$("#adminPanel").classList.add("hidden");$("#loginPanel").classList.remove("hidden");};
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));b.classList.add("active");["ordersTab","productsTab","adminsTab"].forEach(id=>$("#"+id).classList.toggle("hidden",id!==b.dataset.tab));if(b.dataset.tab==="productsTab")loadAdminProducts();if(b.dataset.tab==="adminsTab")loadAdmins();});
async function refreshDashboard(){
  try{
    const d=await api("/api/admin/dashboard");
    $("#stats").innerHTML=[["Orders",d.stats.total],["New orders",d.stats.new],["Completed",d.stats.completed],["Completed sales",money(d.stats.sales)]].map(([a,b])=>`<div class="stat"><strong>${b}</strong><span>${a}</span></div>`).join("");
    $("#ordersList").innerHTML=d.orders.length?d.orders.map(o=>`<div class="order-card"><div><strong>${escapeHtml(o.order_code)} · ${escapeHtml(o.customer_name)}</strong><p>${escapeHtml(o.phone)} · ${escapeHtml(o.location)}</p><p>${money(o.total)} · ${new Date(o.created_at).toLocaleString()}</p><span class="status ${o.status}">${escapeHtml(o.status.replaceAll("_"," "))}</span></div><div class="order-actions"><select data-status="${o.id}">${["new","accepted","preparing","ready","out_for_delivery","completed","cancelled"].map(s=>`<option ${s===o.status?"selected":""} value="${s}">${s.replaceAll("_"," ")}</option>`).join("")}</select><input data-feedback="${o.id}" placeholder="Feedback" value="${escapeHtml(o.admin_feedback||"")}"><button class="btn btn-primary small-btn" data-saveorder="${o.id}">Update</button></div></div>`).join(""):"<p class='muted'>No orders have arrived yet.</p>";
    $("#ordersList").querySelectorAll("[data-saveorder]").forEach(b=>b.onclick=async()=>{const id=b.dataset.saveorder;try{await api(`/api/admin/orders/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:$(`[data-status="${id}"]`).value,feedback:$(`[data-feedback="${id}"]`).value})});await refreshDashboard();}catch(err){alert(err.message);}});
  }catch(err){console.error(err);}
}
async function loadAdminProducts(){
  const list=await api("/api/admin/products");
  $("#adminProducts").innerHTML=list.map(p=>`<div class="admin-product"><img src="${escapeHtml(productImage(p))}" alt=""><div class="grow"><strong>${escapeHtml(p.name)}</strong><div class="muted">${escapeHtml(p.category)} · ${money(p.price)} · ${p.available?"Available":"Hidden"}</div></div><button class="btn btn-light" data-toggle="${p.id}" data-available="${p.available}">${p.available?"Hide":"Show"}</button>${currentAdmin.role==="super_admin"?`<button class="btn btn-light" data-delete="${p.id}">Delete</button>`:""}</div>`).join("");
  $("#adminProducts").querySelectorAll("[data-toggle]").forEach(b=>b.onclick=async()=>{const p=list.find(x=>x.id===Number(b.dataset.toggle));const fd=new FormData();fd.set("name",p.name);fd.set("category",p.category);fd.set("description",p.description||"");fd.set("price",p.price);fd.set("available",String(!p.available));await api(`/api/admin/products/${p.id}`,{method:"PUT",body:fd});loadAdminProducts();});
  $("#adminProducts").querySelectorAll("[data-delete]").forEach(b=>b.onclick=async()=>{if(confirm("Delete this product?")){await api(`/api/admin/products/${b.dataset.delete}`,{method:"DELETE"});loadAdminProducts();loadProducts();}});
}
$("#productForm").addEventListener("submit",async e=>{
  e.preventDefault();try{await api("/api/admin/products",{method:"POST",body:new FormData(e.target)});e.target.reset();message($("#productMessage"),"Product added to the menu.");await loadAdminProducts();await loadProducts();}catch(err){message($("#productMessage"),err.message,true);}
});
async function loadAdmins(){
  if(currentAdmin.role!=="super_admin")return;
  const list=await api("/api/admin/admins");
  $("#adminUsers").innerHTML=list.map(a=>`<div class="admin-user"><strong>${escapeHtml(a.name)}</strong> · ${escapeHtml(a.email)} · ${escapeHtml(a.role)} · ${a.active?"Active":"Disabled"} ${a.role!=="super_admin"?`<button class="btn btn-light" data-admin-toggle="${a.id}" data-active="${a.active}">${a.active?"Disable":"Enable"}</button>`:""}</div>`).join("");
  $("#adminUsers").querySelectorAll("[data-admin-toggle]").forEach(b=>b.onclick=async()=>{await api(`/api/admin/admins/${b.dataset.adminToggle}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({active:b.dataset.active!=="true"})});loadAdmins();});
}
$("#adminForm").addEventListener("submit",async e=>{
  e.preventDefault();try{const data=Object.fromEntries(new FormData(e.target));await api("/api/admin/admins",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});e.target.reset();message($("#adminMessage"),"Administrator account created.");loadAdmins();}catch(err){message($("#adminMessage"),err.message,true);}
});
let previousNewOrders = null;
setInterval(async()=>{
  if(!currentAdmin)return;
  try{
    const d=await api("/api/admin/dashboard");
    if(previousNewOrders!==null&&Number(d.stats.new)>previousNewOrders){
      if("Notification" in window){
        if(Notification.permission==="granted")new Notification("BiteHub: New order received",{body:`You have ${d.stats.new} new order(s).`});
        else if(Notification.permission==="default")Notification.requestPermission();
      }
      try{const Ctx=window.AudioContext||window.webkitAudioContext;const ctx=new Ctx();const osc=ctx.createOscillator();const gain=ctx.createGain();osc.connect(gain);gain.connect(ctx.destination);osc.frequency.value=740;gain.gain.value=.07;osc.start();osc.stop(ctx.currentTime+.18);}catch{}
      refreshDashboard();
    }
    previousNewOrders=Number(d.stats.new);
  }catch{}
},15000);

loadProducts().catch(err=>{$("#products").innerHTML=`<p class="message error">${escapeHtml(err.message)} Make sure the database is connected and products have been added by an admin.</p>`;});
