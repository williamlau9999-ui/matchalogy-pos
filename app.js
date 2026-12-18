import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getFirestore, collection, addDoc, getDocs, getDoc, setDoc, deleteDoc, doc, updateDoc, query, orderBy, onSnapshot, runTransaction, serverTimestamp, where } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";

// 🔥 FIREBASE CONFIG
const firebaseConfig = {
  apiKey: "AIzaSyD1ggANpmGObfPNaD0aFK9ZdM_hvyEFh2A",
  authDomain: "matchalogy--pos.firebaseapp.com",
  projectId: "matchalogy--pos",
  storageBucket: "matchalogy--pos.firebasestorage.app",
  messagingSenderId: "409490156449",
  appId: "1:409490156449:web:b7583414b5c16dca9f39e0",
  measurementId: "G-M6CY1YCQCT"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

const CLOUDINARY_CLOUD_NAME = "ddtusynwx";
const CLOUDINARY_UPLOAD_PRESET = "matchalogy_products";
const CLOUDINARY_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;

let appStarted = false;
let currentStaffRole = "";
let currentStaffName = "";
let pendingUnsubscribe = null;
let preparingUnsubscribe = null;
const recentOrders = new Map();
let receiptOrderId = null;

let cart = [];
let editingId = null;
let currentCategory = "all";
let selectedProduct = null;
let sortableInstance = null;
let allClosings = [];
let fullMonthSales = {};
let fullAllTimeSales = {};
let currentSalesView = "month";
let productCache = new Map();
let pendingImageFile = null;
let editingImageUrl = "";
let editingImagePath = "";
let removeCurrentImage = false;

// ---------- HELPERS ----------
function $(id){ return document.getElementById(id); }
function getValue(id){ return $(id) ? $(id).value : ""; }
function setValue(id,value){ if($(id)){ $(id).value = value ?? ""; } }
function setText(id,value){ if($(id)){ $(id).innerText = value; } }
function setHTML(id,value){ if($(id)){ $(id).innerHTML = value; } }
function show(id){ if($(id)){ $(id).style.display = "flex"; } }
function hide(id){ if($(id)){ $(id).style.display = "none"; } }

function escapeHTML(value){
  return String(value ?? "")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

function toDate(value){
  if(!value){ return new Date(); }
  if(value.seconds){ return new Date(value.seconds * 1000); }
  if(value.toDate){ return value.toDate(); }
  return new Date(value);
}

// 数据库里仍然存 "Shopee"，旧记录和结账统计才不会断开；画面上显示 "Shopee / Grab"
function paymentLabel(value){ return value === "Shopee" ? "Shopee / Grab" : String(value || ""); }
function paymentValue(text){
  const value = String(text || "").trim();
  return ["shopee","grab","shopee / grab","shopee/grab"].includes(value.toLowerCase()) ? "Shopee" : value;
}

function money(value){ return (Number(value) || 0).toFixed(2); }

function getModifierHTML(item){
  const main = [item.milk, item.ice, item.sweet].filter(Boolean).join(" · ");
  let html = "";
  if(main){ html += main; }
  if(item.addon && item.addon !== "None"){ html += `${html ? "<br>" : ""}${escapeHTML(item.addon)}`; }
  if(item.note){ html += `${html ? "<br>" : ""}Note: ${escapeHTML(item.note)}`; }
  return html;
}

const DEFAULT_MODIFIER_OPTIONS = {
  milk:[
    {value:"",label:"None"},
    {value:"Full Cream Milk",label:"Full Cream Milk"},
    {value:"Oat Milk",label:"Oat Milk"},
    {value:"Coconut Milk",label:"Coconut Milk"}
  ],
  ice:[
    {value:"",label:"None"},
    {value:"Hot",label:"Hot"},
    {value:"Recommend Ice",label:"Recommend Ice"},
    {value:"Less Ice",label:"Less Ice"},
    {value:"Half Ice",label:"Half Ice"},
    {value:"Slight Ice",label:"Slight Ice"},
    {value:"No Ice",label:"No Ice"}
  ],
  sweet:[
    {value:"",label:"None"},
    {value:"Normal Sweet",label:"Normal Sweet"},
    {value:"Less Sweet",label:"Less Sweet"},
    {value:"Half Sweet",label:"Half Sweet"},
    {value:"Slightly Sweet",label:"Slightly Sweet"},
    {value:"No Additional Sugar",label:"No Additional Sugar"}
  ],
  addon:[
    {value:"0",label:"None",price:0},
    {value:"3",label:"Extra Shot +RM3",price:3},
    {value:"6",label:"Extra Double Shot +RM6",price:6}
  ]
};

function booleanValue(value,fallback=false){
  if(typeof value === "boolean") return value;
  if(value === "yes" || value === 1 || value === "1") return true;
  if(value === "no" || value === 0 || value === "0") return false;
  return fallback;
}

function normalizeTextOptions(options,fallback){
  const source = Array.isArray(options) && options.length ? options : fallback;
  return source.map(option=>{
    if(typeof option === "string"){ return {value:option,label:option || "None"}; }
    return { value:String(option?.value ?? option?.label ?? ""), label:String(option?.label ?? option?.value ?? "None") };
  });
}

function normalizeAddonOptions(options){
  const source = Array.isArray(options) && options.length ? options : DEFAULT_MODIFIER_OPTIONS.addon;
  const normalized = source.map(option=>{
    if(typeof option === "string"){
      const priceMatch = option.match(/RM\s*(\d+(?:\.\d+)?)/i);
      const price = priceMatch ? Number(priceMatch[1]) : 0;
      return {value:String(price),label:option,price};
    }
    const price = Number(option?.price ?? option?.value) || 0;
    return {
      value:String(option?.value ?? price),
      label:String(option?.label ?? option?.name ?? (price ? `Add-on +RM${price}` : "None")),
      price
    };
  });
  if(!normalized.some(option=>Number(option.price) === 0)){
    normalized.unshift({value:"0",label:"None",price:0});
  }
  return normalized;
}

function getProductModifierConfig(product={}){
  const enabled = booleanValue(product.modifierEnabled,false);
  return {
    enabled,
    showMilk:enabled && booleanValue(product.showMilk,true),
    showIce:enabled && booleanValue(product.showIce,true),
    showSweet:enabled && booleanValue(product.showSweet,true),
    showAddon:enabled && booleanValue(product.showAddon,true),
    showNote:enabled && booleanValue(product.showNote,true),
    milkOptions:normalizeTextOptions(product.milkOptions,DEFAULT_MODIFIER_OPTIONS.milk),
    iceOptions:normalizeTextOptions(product.iceOptions,DEFAULT_MODIFIER_OPTIONS.ice),
    sweetOptions:normalizeTextOptions(product.sweetOptions,DEFAULT_MODIFIER_OPTIONS.sweet),
    addonOptions:normalizeAddonOptions(product.addonOptions)
  };
}

function populateSelect(id,options,selectedValue=""){
  const select = $(id);
  if(!select) return;
  const normalizedSelected = String(selectedValue ?? "");
  let list = [...options];
  if(normalizedSelected && !list.some(option=>String(option.value) === normalizedSelected)){
    list.push({value:normalizedSelected,label:normalizedSelected,price:0});
  }
  select.innerHTML = list.map(option=>`
    <option value="${escapeHTML(option.value)}" data-price="${Number(option.price) || 0}">
      ${escapeHTML(option.label)}
    </option>
  `).join("");
  select.value = list.some(option=>String(option.value) === normalizedSelected) ? normalizedSelected : String(list[0]?.value ?? "");
}

function setVisible(id,visible){
  const element = $(id);
  if(element) element.style.display = visible ? "" : "none";
}

function syncProductSettingsVisibility(){
  const enabled = getValue("modifierEnabled") === "yes";
  setVisible("productModifierSettings",enabled);
  setVisible("productMilkSettings",enabled && getValue("showMilk") === "yes");
  setVisible("productIceSettings",enabled && getValue("showIce") === "yes");
  setVisible("productSweetSettings",enabled && getValue("showSweet") === "yes");
  setVisible("productAddonSettings",enabled && getValue("showAddon") === "yes");
  setVisible("productNoteSettings",enabled && getValue("showNote") === "yes");
}

function showProductPhotoPreview(url){
  const preview = $("productImagePreview");
  if(!preview) return;
  preview.onerror = ()=>{ preview.onerror = null; preview.src = "./logo.png"; };
  preview.src = url || "./logo.png";
}

function resetProductImageEditor(product={}){
  pendingImageFile = null;
  removeCurrentImage = false;
  editingImageUrl = String(product.image || product.imageUrl || "");
  editingImagePath = String(product.imagePath || "");
  setValue("image",editingImageUrl);
  setValue("imagePath",editingImagePath);
  if($("productImageFile")) $("productImageFile").value = "";
  setText("imageUploadStatus",editingImageUrl ? "Current photo will be kept unless you choose a new one or remove it." : "Choose a photo. It will be compressed and uploaded to Cloudinary when you save.");
  showProductPhotoPreview(editingImageUrl || "./logo.png");
}

function safeFileName(value){ return String(value || "product").toLowerCase().replace(/[^a-z0-9._-]+/g,"-").replace(/-+/g,"-").slice(0,80); }

async function compressProductImage(file){
  if(!file.type.startsWith("image/")){ throw new Error("Please choose an image file."); }
  if(file.size > 12 * 1024 * 1024){ throw new Error("Photo is too large. Maximum size is 12MB."); }
  const objectUrl = URL.createObjectURL(file);
  try{
    const image = await new Promise((resolve,reject)=>{
      const img = new Image();
      img.onload = ()=>resolve(img);
      img.onerror = ()=>reject(new Error("Unable to read this photo."));
      img.src = objectUrl;
    });
    const maxSide = 1600;
    const scale = Math.min(1,maxSide / Math.max(image.naturalWidth,image.naturalHeight));
    const width = Math.max(1,Math.round(image.naturalWidth * scale));
    const height = Math.max(1,Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    context.drawImage(image,0,0,width,height);
    const blob = await new Promise(resolve=> canvas.toBlob(resolve,"image/jpeg",0.84) );
    if(!blob) throw new Error("Unable to prepare this photo.");
    return blob;
  }finally{
    URL.revokeObjectURL(objectUrl);
  }
}

async function uploadProductPhoto(file,productId){
  const blob = await compressProductImage(file);
  const formData = new FormData();
  const fileName = `${safeFileName(file.name.replace(/\.[^.]+$/,"")) || "product"}.jpg`;
  formData.append("file",blob,fileName);
  formData.append("upload_preset",CLOUDINARY_UPLOAD_PRESET);
  formData.append("folder","matchalogy/products");
  formData.append("context",`product_id=${productId}`);
  const response = await fetch(CLOUDINARY_UPLOAD_URL, { method:"POST", body:formData });
  let result = {};
  try{ result = await response.json(); }catch(error){ throw new Error("Cloudinary returned an invalid response."); }
  if(!response.ok || !result.secure_url){ throw new Error(result?.error?.message || "Unable to upload this photo to Cloudinary."); }
  return { image:result.secure_url, imagePath:result.public_id || "" };
}

// ---------- PRODUCTS ----------
// 把整份菜单合并成一份文档，顾客打开点餐页只读 1 次，不用再读每一个商品
async function syncMenu(){
  if(!["owner","manager"].includes(currentStaffRole)) return;
  try{
    const items = [...productCache.values()].map(product=>{
      const { createdAt, updatedAt, ...rest } = product;
      return rest;
    });
    await setDoc(doc(db,"menu","current"), { items, updatedAt:serverTimestamp() });
  }catch(error){
    console.error("菜单同步失败",error);
  }
}

async function ensureMenu(){
  if(!["owner","manager"].includes(currentStaffRole)) return;
  const snapshot = await getDoc(doc(db,"menu","current"));
  if(!snapshot.exists()) await syncMenu();
}

async function loadProducts(force=false){
  let productList;
  if(!force && productCache.size){
    productList = [...productCache.values()];   // 切换分类不用重新读取
  }else{
    const snapshot = await getDocs(collection(db,"products"));
    productList = [];
    snapshot.forEach(docSnap=>{ productList.push({id:docSnap.id,...docSnap.data()}); });
    productList.sort((a,b)=> Number(a.sort ?? 9999999999999) - Number(b.sort ?? 9999999999999) );
    productCache = new Map(productList.map(product=>[product.id,product]));
    if(force) syncMenu();   // 新增、修改、删除、排序、Sold Out 之后更新顾客看到的菜单
  }

  const visibleProducts = productList.filter(product=>{
    const category = String(product.category || "").toLowerCase();
    return currentCategory === "all" || category === currentCategory;
  });

  const html = visibleProducts.map(product=>{
    const price = Number(product.price) || 0;
    const available = product.available !== false;
    const image = product.image || product.imageUrl || product.photo || "./logo.png";
    return `
      <div class="card ${available ? "" : "sold-out"}" data-id="${escapeHTML(product.id)}">
        ${available ? "" : '<div class="sold-out-badge">Sold Out</div>'}
        <img src="${escapeHTML(image)}" alt="${escapeHTML(product.name || "")}" loading="lazy" onerror="this.onerror=null;this.src='./logo.png';">
        <div class="card-body">
          <div class="drag-handle">☰</div>
          <div class="name">${escapeHTML(product.name || "")}</div>
          <div class="price">${escapeHTML(product.category || "Menu")} · RM ${money(price)}</div>
          <div class="actions">
            <button class="small-btn edit" data-id="${escapeHTML(product.id)}">Edit</button>
            <button class="small-btn delete" data-delete="${escapeHTML(product.id)}">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join("");

  setHTML("products",html || '<div class="card-box">No products found.</div>');
  bindProductClicks();
  bindProductActions();
  initSortable();
}

function openStaffModifier(product){
  const config = getProductModifierConfig(product);
  if(!config.enabled){
    addPlainCartItem(product.name,Number(product.price) || 0);
    return;
  }
  selectedProduct = product;
  setText("modifierTitle",product.name || "Product");
  setVisible("staffMilkGroup",config.showMilk);
  setVisible("staffIceGroup",config.showIce);
  setVisible("staffSweetGroup",config.showSweet);
  setVisible("staffAddonGroup",config.showAddon);
  setVisible("staffNoteGroup",config.showNote);

  populateSelect("milkSelect",config.milkOptions,config.showMilk ? product.defaultMilk || "" : "");
  populateSelect("iceSelect",config.iceOptions,config.showIce ? product.defaultIce || "" : "");
  populateSelect("sweetSelect",config.sweetOptions,config.showSweet ? product.defaultSweet || "" : "");
  populateSelect("addonSelect",config.addonOptions,config.showAddon ? product.defaultAddon || "0" : "0");
  setValue("noteInput",config.showNote ? product.defaultNote || "" : "");

  const hasVisibleFields = config.showMilk || config.showIce || config.showSweet || config.showAddon || config.showNote;
  if(!hasVisibleFields){
    addPlainCartItem(product.name,Number(product.price) || 0);
    selectedProduct = null;
    return;
  }
  show("modifierModal");
}

function bindProductClicks(){
  document.querySelectorAll(".card").forEach(card=>{
    card.addEventListener("click",event=>{
      if( event.target.classList.contains("edit") || event.target.classList.contains("delete") || event.target.classList.contains("drag-handle") ) return;
      const product = productCache.get(card.dataset.id);
      if(!product) return;
      if(product.available === false){ alert("This product is marked Sold Out."); return; }
      openStaffModifier(product);
    });
  });
}

function bindProductActions(){
  document.querySelectorAll("[data-delete]").forEach(button=>{
    button.addEventListener("click",async()=>{
      const product = productCache.get(button.dataset.delete);
      if(!product || !confirm("Delete this product?")) return;
      await deleteDoc(doc(db,"products",button.dataset.delete));
      loadProducts(true);
    });
  });

  document.querySelectorAll(".edit").forEach(button=>{
    button.addEventListener("click",()=>{
      const product = productCache.get(button.dataset.id);
      if(!product) return;
      editingId = product.id;
      const config = getProductModifierConfig(product);
      setText("productModalTitle","Edit Product");
      setValue("name",product.name || "");
      setValue("price",Number(product.price) || 0);
      const productCategory = String(product.category || "other").toLowerCase();
      setValue("category", ["matcha","espresso","basque","mousse","other"].includes(productCategory) ? productCategory : "other");
      setValue("productAvailable",product.available === false ? "no" : "yes");
      setValue("modifierEnabled",config.enabled ? "yes" : "no");
      setValue("showMilk",config.showMilk ? "yes" : "no");
      setValue("showIce",config.showIce ? "yes" : "no");
      setValue("showSweet",config.showSweet ? "yes" : "no");
      setValue("showAddon",config.showAddon ? "yes" : "no");
      setValue("showNote",config.showNote ? "yes" : "no");

      populateSelect("defaultMilk",config.milkOptions,product.defaultMilk || "");
      populateSelect("defaultIce",config.iceOptions,product.defaultIce || "");
      populateSelect("defaultSweet",config.sweetOptions,product.defaultSweet || "");
      populateSelect("defaultAddon",config.addonOptions,product.defaultAddon || "0");
      setValue("defaultNote",product.defaultNote || "");

      resetProductImageEditor(product);
      syncProductSettingsVisibility();
      show("productModal");
    });
  });
}

function initSortable(){
  const productsEl = $("products");
  if(!productsEl || typeof Sortable === "undefined"){ return; }
  if(sortableInstance){ sortableInstance.destroy(); }
  sortableInstance = new Sortable(productsEl, {
    handle:".drag-handle", animation:150, ghostClass:"dragging",
    onEnd: async ()=>{
      const cards = document.querySelectorAll(".card");
      for(let i=0;i<cards.length;i++){
        const id = cards[i].dataset.id;
        await updateDoc(doc(db,"products",id), { sort:i });
      }
      await loadProducts(true);
    }
  });
}

// ---------- CART ----------
function addPlainCartItem(name,price){
  const existing = cart.find(i=> i.name === name && !i.milk && !i.ice && !i.sweet && !i.addon && !i.note );
  if(existing){ existing.qty += 1; }else{ cart.push({ name, price, qty:1 }); }
  renderCart();
}

// ---------- RENDER CART ----------
function renderCart(){
  let html = "";
  let subtotal = 0;
  cart.forEach((item,index)=>{
    const lineTotal = (Number(item.price) || 0) * (Number(item.qty) || 0);
    subtotal += lineTotal;
    const modifierHTML = getModifierHTML(item);
    html += `
      <li>
        <strong>${escapeHTML(item.name)}</strong>
        ${modifierHTML ? `<br><small>${modifierHTML}</small>` : ""}
        <br><br>
        x${item.qty} - RM${money(lineTotal)}
        <button class="remove-btn minus-btn" data-index="${index}">-</button>
        <button class="remove-btn plus-btn" data-index="${index}">+</button>
        <button class="remove-btn delete-cart-btn" data-index="${index}">❌</button>
      </li>
    `;
  });

  setHTML("cart",html);
  const discount = Number(getValue("discount")) || 0;
  const total = Math.max(0, subtotal - discount);
  setText("total", money(total));

  document.querySelectorAll(".minus-btn").forEach(btn=>{
    btn.addEventListener("click",()=>{
      const index = Number(btn.dataset.index);
      cart[index].qty -= 1;
      if(cart[index].qty <= 0){ cart.splice(index,1); }
      renderCart();
    });
  });

  document.querySelectorAll(".plus-btn").forEach(btn=>{
    btn.addEventListener("click",()=>{
      const index = Number(btn.dataset.index);
      cart[index].qty += 1;
      renderCart();
    });
  });

  document.querySelectorAll(".delete-cart-btn").forEach(btn=>{
    btn.addEventListener("click",()=>{
      cart.splice(Number(btn.dataset.index), 1);
      renderCart();
    });
  });
}

// ---------- MODIFIER ----------
if($("addModifierBtn")){
  $("addModifierBtn").addEventListener("click",()=>{
    if(!selectedProduct) return;
    const config = getProductModifierConfig(selectedProduct);
    const milk = config.showMilk ? getValue("milkSelect") : "";
    const ice = config.showIce ? getValue("iceSelect") : "";
    const sweet = config.showSweet ? getValue("sweetSelect") : "";
    const note = config.showNote ? getValue("noteInput").trim().slice(0,200) : "";
    const addonSelect = $("addonSelect");
    const selectedAddonOption = config.showAddon && addonSelect ? addonSelect.selectedOptions[0] : null;
    const addonCode = selectedAddonOption ? selectedAddonOption.value : "0";
    const addonPrice = selectedAddonOption ? Number(selectedAddonOption.dataset.price) || 0 : 0;
    const addonName = selectedAddonOption ? selectedAddonOption.text.trim() : "None";
    const finalPrice = (Number(selectedProduct.price) || 0) + addonPrice;

    const existing = cart.find(item=>
      item.productId === selectedProduct.id && item.milk === milk && item.ice === ice &&
      item.sweet === sweet && item.addonCode === addonCode && item.note === note && Number(item.price) === Number(finalPrice)
    );

    if(existing){ existing.qty += 1; }else{
      cart.push({ productId:selectedProduct.id, name:selectedProduct.name, price:finalPrice, qty:1, milk, ice, sweet, addon:addonName, addonCode, note });
    }
    selectedProduct = null;
    renderCart();
    hide("modifierModal");
  });
}

// ---------- PRODUCT MODAL + SAVE PRODUCT ----------
function prepareNewProductForm(){
  editingId = null;
  setText("productModalTitle","Add Product");
  setValue("name",""); setValue("price",""); setValue("category","matcha"); setValue("productAvailable","yes");
  setValue("modifierEnabled","no"); setValue("showMilk","yes"); setValue("showIce","yes"); setValue("showSweet","yes");
  setValue("showAddon","yes"); setValue("showNote","yes");
  populateSelect("defaultMilk",DEFAULT_MODIFIER_OPTIONS.milk,"");
  populateSelect("defaultIce",DEFAULT_MODIFIER_OPTIONS.ice,"");
  populateSelect("defaultSweet",DEFAULT_MODIFIER_OPTIONS.sweet,"");
  populateSelect("defaultAddon",DEFAULT_MODIFIER_OPTIONS.addon,"0");
  setValue("defaultNote","");
  resetProductImageEditor({});
  syncProductSettingsVisibility();
}

if($("openProductBtn")){ $("openProductBtn").addEventListener("click",()=>{ prepareNewProductForm(); show("productModal"); }); }
if($("closeProductBtn")){ $("closeProductBtn").addEventListener("click",()=>hide("productModal")); }

["modifierEnabled","showMilk","showIce","showSweet","showAddon","showNote"].forEach(id=>{
  if($(id)) $(id).addEventListener("change",syncProductSettingsVisibility);
});

if($("productImageFile")){
  $("productImageFile").addEventListener("change",event=>{
    const file = event.target.files?.[0] || null;
    pendingImageFile = file; removeCurrentImage = false;
    if(!file){ showProductPhotoPreview(editingImageUrl || "./logo.png"); return; }
    if(!file.type.startsWith("image/")){ alert("Please choose an image file."); event.target.value = ""; pendingImageFile = null; return; }
    const previewUrl = URL.createObjectURL(file);
    showProductPhotoPreview(previewUrl);
    setText("imageUploadStatus",`${file.name} selected. Photo will upload to Cloudinary when you save.`);
    setTimeout(()=>URL.revokeObjectURL(previewUrl),10000);
  });
}

if($("removeProductImageBtn")){
  $("removeProductImageBtn").addEventListener("click",()=>{
    pendingImageFile = null; removeCurrentImage = true;
    if($("productImageFile")) $("productImageFile").value = "";
    setValue("image",""); setValue("imagePath","");
    showProductPhotoPreview("./logo.png");
    setText("imageUploadStatus","Photo will be removed when you save.");
  });
}

if($("saveBtn")){
  $("saveBtn").addEventListener("click",async()=>{
    const name = getValue("name").trim();
    const price = Number(getValue("price"));
    const category = getValue("category").trim().toLowerCase();
    if(!name || !Number.isFinite(price) || price < 0){ alert("请填写正确的商品名称和价格"); return; }

    const button = $("saveBtn");
    button.disabled = true; button.innerText = pendingImageFile ? "Uploading Photo..." : "Saving...";

    const productRef = editingId ? doc(db,"products",editingId) : doc(collection(db,"products"));
    let nextImage = removeCurrentImage ? "" : editingImageUrl;
    let nextImagePath = removeCurrentImage ? "" : editingImagePath;

    try{
      if(pendingImageFile){
        const uploaded = await uploadProductPhoto(pendingImageFile,productRef.id);
        nextImage = uploaded.image; nextImagePath = uploaded.imagePath;
      }
      const modifierEnabled = getValue("modifierEnabled") === "yes";
      const showMilk = modifierEnabled && getValue("showMilk") === "yes";
      const showIce = modifierEnabled && getValue("showIce") === "yes";
      const showSweet = modifierEnabled && getValue("showSweet") === "yes";
      const showAddon = modifierEnabled && getValue("showAddon") === "yes";
      const showNote = modifierEnabled && getValue("showNote") === "yes";

      const productData = {
        name, price, category, image:nextImage, imagePath:nextImagePath,
        available:getValue("productAvailable") !== "no", modifierEnabled, showMilk, showIce, showSweet, showAddon, showNote,
        defaultMilk:showMilk ? getValue("defaultMilk") : "", defaultIce:showIce ? getValue("defaultIce") : "",
        defaultSweet:showSweet ? getValue("defaultSweet") : "", defaultAddon:showAddon ? getValue("defaultAddon") || "0" : "0",
        defaultNote:showNote ? getValue("defaultNote").trim().slice(0,200) : "",
        milkOptions:DEFAULT_MODIFIER_OPTIONS.milk, iceOptions:DEFAULT_MODIFIER_OPTIONS.ice, sweetOptions:DEFAULT_MODIFIER_OPTIONS.sweet,
        addonOptions:DEFAULT_MODIFIER_OPTIONS.addon, updatedAt:serverTimestamp()
      };
      if(!editingId){ productData.sort = Date.now(); productData.createdAt = serverTimestamp(); }
      await setDoc(productRef,productData,{merge:true});
      alert(editingId ? "Updated ✅" : "Added ✅");
      editingId = null; hide("productModal"); await loadProducts(true);
    }catch(error){
      console.error(error); alert(error.message || "Unable to save this product.");
    }finally{
      button.disabled = false; button.innerText = "Save Product";
    }
  });
}

// ---------- CHECKOUT ----------
if($("clearCartBtn")){ $("clearCartBtn").addEventListener("click",()=>{ cart = []; renderCart(); }); }

let checkoutBusy = false;

function setCheckoutButtons(disabled){
  ["cashBtn","tngBtn","ShopeeBtn"].forEach(id=>{ if($(id)) $(id).disabled = disabled; });
}

// 随机 6 位订单号（不会让顾客看出今天是第几单）；会避开今天已经用过的号码
function newOrderNo(){
  const used = new Set([...recentOrders.values()].map(order=>String(order.orderNo)));
  let orderNo = "";
  do{ orderNo = String(100000 + Math.floor(Math.random() * 900000)); }while(used.has(orderNo));
  return orderNo;
}

async function checkout(method,cashInfo={}){
  if(checkoutBusy) return;
  if(cart.length === 0){ alert("Cart empty"); return; }
  checkoutBusy = true; setCheckoutButtons(true);
  try{
    const orderNote = getValue("orderNote");
    const subtotal = cart.reduce((s,i)=> s + ((Number(i.price) || 0) * (Number(i.qty) || 0)), 0);
    const discount = Number(getValue("discount")) || 0;
    const total = Math.max(0, subtotal - discount);

    const orderNo = newOrderNo();
    const orderData = { orderNo, items:cart, subtotal, discount, total, payment:method, note:orderNote, time:new Date(), prepStatus:"preparing", staffName:currentStaffName, staffUid:auth.currentUser?.uid || "" };
    await addDoc(collection(db,"orders"), orderData);

    showReceipt({ ...orderData, ...cashInfo });
    cart = []; setValue("discount",""); setValue("orderNote","");
    renderCart(); loadDashboard();
  }finally{
    checkoutBusy = false; setCheckoutButtons(false);
  }
}

function checkoutWithAlert(method){
  checkout(method).catch(error=>{
    console.error(error);
    alert("订单没有保存成功，购物车还在。请检查网络后再按一次。\n（如果一直失败，可能是 Firebase 额度用完或权限问题。）");
  });
}

if($("cashBtn")){ $("cashBtn").addEventListener("click",()=>{
  if(cart.length === 0){ alert("Cart empty"); return; }
  const subtotal = cart.reduce((s,i)=> s + ((Number(i.price) || 0) * (Number(i.qty) || 0)), 0);
  const discount = Number(getValue("discount")) || 0;
  openCashModal(Math.max(0, subtotal - discount), info=>checkout("Cash",info));
}); }
if($("tngBtn")){ $("tngBtn").addEventListener("click",()=>{ checkoutWithAlert("TNG"); }); }
if($("ShopeeBtn")){ $("ShopeeBtn").addEventListener("click",()=>{ checkoutWithAlert("Shopee"); }); }
if($("discount")){ $("discount").addEventListener("input",()=>{ renderCart(); }); }

// ---------- CATEGORY TABS ----------
document.querySelectorAll(".tab").forEach(tab=>{
  tab.addEventListener("click",()=>{
    document.querySelectorAll(".tab").forEach(t=>{ t.classList.remove("active"); });
    tab.classList.add("active");
    currentCategory = tab.dataset.category;
    loadProducts();
  });
});

// ---------- DASHBOARD ----------
function renderTopSelling(data){
  const sorted = Object.entries(data).sort((a,b)=>b[1]-a[1]).slice(0,3);
  if(sorted.length === 0){ return "-"; }
  return sorted.map((item,index)=>`<div>${index + 1}. ${escapeHTML(item[0])} x${item[1]}</div>`).join("");
}

function renderFullSales(data){
  const sorted = Object.entries(data).sort((a,b)=>b[1]-a[1]);
  if(sorted.length === 0){ return "<div>No sales data</div>"; }
  return sorted.map((item,index)=>`
    <div class="full-sales-row">
      <span>${index + 1}. ${escapeHTML(item[0])}</span><strong>x${item[1]}</strong>
    </div>
  `).join("");
}

let todayUnsubscribe = null;
let todayKey = "";

function startOfToday(){ const d = new Date(); d.setHours(0,0,0,0); return d; }

// 只监听"今天"的订单：第一次读今天的订单，之后只读有变动的那几张，不再重复读全部
function startTodayListener(){
  if(todayUnsubscribe){ todayUnsubscribe(); }
  todayKey = dayKey();
  const q = query(collection(db,"orders"), where("time",">=",startOfToday()));
  todayUnsubscribe = onSnapshot(q, snapshot=>{
    const orders = [];
    snapshot.forEach(docSnap=>{ orders.push({ id:docSnap.id, order:docSnap.data() }); });
    orders.sort((a,b)=> toDate(b.order.time) - toDate(a.order.time));
    renderToday(orders);
  }, error=>{
    console.error(error);
    setHTML("ordersList","<p>无法读取订单（可能是今天的读取额度已用完）。</p>");
  });
}

// 旧代码里收款后会调用 loadDashboard()，现在数据是实时更新的，这里只确保监听已开启
function loadDashboard(){ if(!todayUnsubscribe) startTodayListener(); }

setInterval(()=>{ if(todayUnsubscribe && dayKey() !== todayKey) startTodayListener(); },60000);

function renderToday(orders){
  let revenue = 0; let discountTotal = 0;
  let topToday = {}; let hourlySales = {}; let ordersHTML = "";
  recentOrders.clear();

  orders.forEach(({id,order})=>{
    const orderDate = toDate(order.time);
    const slot = Math.floor(orderDate.getHours() / 2) * 2;
    hourlySales[slot] = (hourlySales[slot] || 0) + (Number(order.total) || 0);
    revenue += Number(order.total) || 0;
    discountTotal += Number(order.discount) || 0;
    (order.items || []).forEach(item=>{ topToday[item.name] = (topToday[item.name] || 0) + (Number(item.qty) || 0); });
    recentOrders.set(id, order);

    ordersHTML += `
      <div class="order-card">
        <div class="order-header" onclick="openOrderReceipt('${id}')">
          <div><span class="order-no">${order.orderNo ? "#" + order.orderNo : ""}</span> <span class="order-clock">${orderDate.toLocaleTimeString()}</span></div>
          <div>RM ${money(order.total)}</div>
        </div>
      </div>
    `;
  });

  setText("todayRevenue",money(revenue)); setText("todayOrders",orders.length); setText("todayDiscount",money(discountTotal));
  setHTML("ordersList",ordersHTML);
  setHTML("topSellingToday", renderTopSelling(topToday));

  const peak = Object.entries(hourlySales).sort((a,b)=>b[1]-a[1])[0];
  if(peak){
    const startHour = Number(peak[0]);
    setText("peakHour", `${String(startHour).padStart(2,"0")}:00 - ${String(startHour + 2).padStart(2,"0")}:00`);
  }else{
    setText("peakHour","-");
  }
}

window.openOrderReceipt = function(id){
  const order = recentOrders.get(id);
  if(order) showReceipt(order,id);
}

window.deleteOrder = async function(id){
  const ok = confirm("Delete order?");
  if(!ok) return false;
  await deleteDoc(doc(db,"orders",id));
  loadDashboard();
  return true;
}

window.editOrder = async function(id){
  const orderRef = doc(db,"orders",id);
  const orderSnap = await getDoc(orderRef);
  const order = orderSnap.data();
  let text = "";
  order.items.forEach(item=>{ text += `${item.name},${item.qty},${item.price}\n`; });

  const result = prompt(`Edit Items\nFormat: name,qty,price\nExample:\nShiro Matcha,2,9.9\nBasque,1,14.9\n`, text);
  if(result === null) return;
  const lines = result.split("\n").filter(line=>line.trim());
  let items = []; let subtotal = 0;
  const previous = [...order.items];
  lines.forEach(line=>{
    const parts = line.split(","); const name = parts[0]; const qty = Number(parts[1]); const price = Number(parts[2]);
    if(name && !isNaN(qty) && !isNaN(price)){
      // 沿用原本的 milk / ice / sweet / add-on / 备注
      let index = previous.findIndex(item=>item.name === name && Number(item.price) === price);
      if(index < 0) index = previous.findIndex(item=>item.name === name);
      const old = index < 0 ? {} : previous.splice(index,1)[0];
      items.push({ ...old, name, qty, price }); subtotal += qty * price;
    }
  });

  const discount = Number(prompt("Discount RM", order.discount || 0)) || 0;
  const total = Math.max(0, subtotal - discount);
  const payment = prompt("Payment Method", paymentLabel(order.payment));
  if(payment === null) return;
  const note = prompt("Order Note", order.note || "");
  if(note === null) return;

  await updateDoc(orderRef, { items, subtotal, discount, total, payment:paymentValue(payment), note });
  loadDashboard();
}

// ---------- RECEIPT ----------
function showReceipt(order,orderId=null){
  receiptOrderId = orderId;   // 只有从 Recent Orders 打开时才显示 Edit / Delete
  setVisible("receiptEditBtn",orderId !== null);
  setVisible("receiptDeleteBtn",orderId !== null);
  const paidAt = toDate(order.time);
  const isQR = order.source === "QR";
  let html = `
    <div class="receipt">
      <div class="receipt-logo"><img src="./logo.png" alt="logo"></div>
      <h2>Matchalogy</h2>
      <p class="receipt-sub">Order #${order.orderNo || ""}</p>
      <p class="receipt-time">${isQR ? "付款时间: " : ""}${paidAt.toLocaleString()}</p>
      ${isQR ? `
        <div class="receipt-customer">
          <strong>QR Order ${escapeHTML(order.customerOrderNo || "")}</strong><br>
          ${order.fulfillment === "delivery" ? `🛵 <strong>DELIVERY</strong> (runner fee 顾客承担)<br>地址: ${escapeHTML(order.deliveryAddress || "-")}<br>` : ""}
          姓名: ${escapeHTML(order.customerName || "-")}<br>
          电话: ${escapeHTML(order.customerPhone || "-")}<br>
          下单时间: ${order.customerOrderedAt ? toDate(order.customerOrderedAt).toLocaleString() : "-"}
        </div>
      ` : ""}
      <hr>
  `;
  order.items.forEach(item=>{
    const modifierHTML = getModifierHTML(item);
    html += `
      <div class="receipt-item">
        <div><strong>${escapeHTML(item.name)}</strong>${modifierHTML ? `<small>${modifierHTML}</small>` : ""}</div>
        <div>x${item.qty}<br>RM ${money((Number(item.price) || 0) * (Number(item.qty) || 0))}</div>
      </div>
    `;
  });
  html += `
      <hr>
      ${order.discount > 0 ? `<div class="receipt-total"><span>Discount</span><strong>- RM ${money(order.discount)}</strong></div>` : ""}
      <div class="receipt-total"><span>Total</span><strong>RM ${money(order.total)}</strong></div>
      <p class="receipt-payment">Payment: ${escapeHTML(paymentLabel(order.payment))}</p>
      ${order.cashReceived != null ? `<p class="receipt-payment">Cash: RM ${money(order.cashReceived)}<br>Change: RM ${money(order.change)}</p>` : ""}
      ${order.note ? `<p>Note: ${escapeHTML(order.note)}</p>` : ""}
      <p class="receipt-thanks">Thank you for visiting 💚</p>
      ${order.staffName ? `<p class="receipt-payment">Served by: ${escapeHTML(order.staffName)}</p>` : ""}
    </div>
  `;
  setHTML("receiptContent",html);
  show("receiptModal");
}

if($("receiptEditBtn")){ $("receiptEditBtn").addEventListener("click",()=>{
  const id = receiptOrderId;
  if(!id) return;
  hide("receiptModal");
  window.editOrder(id);
}); }
if($("receiptDeleteBtn")){ $("receiptDeleteBtn").addEventListener("click",async()=>{
  if(receiptOrderId && await window.deleteOrder(receiptOrderId)) hide("receiptModal");
}); }
if($("closeReceiptBtn")){ $("closeReceiptBtn").addEventListener("click",()=>{ hide("receiptModal"); }); }
if($("printReceiptBtn")){ $("printReceiptBtn").addEventListener("click",()=>{ window.print(); }); }

// ---------- CLOSING & MONTHLY REVENUE & REPORT ----------

// ---------- CASH DRAWER & CLOSE DAY ----------
let closingData = null;
let drawerBusy = false;

function dayKey(){
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

async function readDrawer(){
  const snap = await getDoc(doc(db,"cashDrawer",dayKey()));
  return snap.exists() ? snap.data() : null;
}

if($("openDrawerBtn")){
  $("openDrawerBtn").addEventListener("click",async()=>{
    try{
      const drawer = await readDrawer();
      const answer = prompt("开店备用金 RM（抽屉里开店时的现金）", drawer ? money(drawer.openingFloat) : "");
      if(answer === null) return;
      const amount = Number(answer);
      if(answer.trim() === "" || !Number.isFinite(amount) || amount < 0){ alert("请输入正确的金额"); return; }
      await setDoc(doc(db,"cashDrawer",dayKey()), { openingFloat:amount, openedBy:currentStaffName, openedAt:serverTimestamp() }, { merge:true });
      alert(`备用金已记录：RM ${money(amount)}`);
    }catch(error){
      console.error(error); alert("无法读取或保存备用金，请检查网络和 Firestore Rules。");
    }
  });
}

function updateCloseDiff(){
  if(!closingData) return;
  const floatText = getValue("closeFloat");
  const countedText = getValue("closeCounted");
  const expected = toCents(floatText) + toCents(closingData.cash);
  const ready = floatText !== "" && countedText !== "" && Number(floatText) >= 0 && Number(countedText) >= 0;
  const diff = toCents(countedText) - expected;
  setText("closeExpected", money(expected / 100));
  setText("closeDiffLabel", !ready ? "差额" : diff === 0 ? "刚好" : diff < 0 ? "少了" : "多了");
  setText("closeDiff", money(ready ? Math.abs(diff) / 100 : 0));
  if($("closeDiff")) $("closeDiff").closest(".cash-row").classList.toggle("short", ready && diff !== 0);
  if($("closeConfirmBtn")) $("closeConfirmBtn").disabled = drawerBusy || !ready;
}

async function openCloseModal(){
  if((await getDoc(doc(db,"closings",dayKey()))).exists()){
    alert("今天已经结账过了。\n如果要重新结账，请先在 Monthly Revenue 里删除今天的结账记录（需要 owner / manager）。");
    return;
  }
  const today = new Date().toDateString();
  const snapshot = await getDocs(query(collection(db,"orders"), where("time",">=",startOfToday())));
  const data = { date:today, revenue:0, discount:0, orders:0, cash:0, tng:0, shopee:0 };
  const byStaff = {};

  snapshot.forEach(docSnap=>{
    const order = docSnap.data();
    if(toDate(order.time).toDateString() !== today) return;
    const total = Number(order.total) || 0;
    data.revenue += total;
    data.discount += Number(order.discount) || 0;
    data.orders += 1;
    const name = order.staffName || "未记录";
    if(!byStaff[name]) byStaff[name] = { cash:0, total:0 };
    byStaff[name].total += total;
    if(order.payment === "Cash"){ data.cash += total; byStaff[name].cash += total; }
    if(order.payment === "TNG") data.tng += total;
    if(order.payment === "Shopee") data.shopee += total;
  });

  let drawer = null;
  try{ drawer = await readDrawer(); }catch(error){ console.error(error); }

  closingData = data;
  setText("closeCashSales", money(data.cash));
  setValue("closeFloat", drawer ? money(drawer.openingFloat) : "");
  setValue("closeCounted", "");
  setHTML("closeStaffList", Object.entries(byStaff).map(([name,sum])=>`
    <div>${escapeHTML(name)}：现金 RM ${money(sum.cash)} · 总额 RM ${money(sum.total)}</div>
  `).join("") || "<div>今天还没有订单</div>");
  updateCloseDiff();
  show("closeDayModal");
}

if($("closeDayBtn")){
  $("closeDayBtn").addEventListener("click",async()=>{
    try{ await openCloseModal(); }
    catch(error){ console.error(error); alert("无法读取今天的订单，请检查网络。"); }
  });
}
["closeFloat","closeCounted"].forEach(id=>{ if($(id)) $(id).addEventListener("input",updateCloseDiff); });
if($("closeCancelBtn")){ $("closeCancelBtn").addEventListener("click",()=>{ if(!drawerBusy) hide("closeDayModal"); }); }

if($("closeConfirmBtn")){
  $("closeConfirmBtn").addEventListener("click",async()=>{
    if(drawerBusy || !closingData) return;
    if(!confirm("确定要对今天进行结账关闭吗？")) return;
    drawerBusy = true; updateCloseDiff();
    try{
      const openingFloat = toCents(getValue("closeFloat")) / 100;
      const countedCash = toCents(getValue("closeCounted")) / 100;
      const expectedCash = (toCents(openingFloat) + toCents(closingData.cash)) / 100;
      const cashDiff = (toCents(countedCash) - toCents(expectedCash)) / 100;
      const closingRef = doc(db,"closings",dayKey());   // 一天只能有一条结账记录
      const payload = { ...closingData, dayKey:dayKey(), openingFloat, expectedCash, countedCash, cashDiff, closedBy:currentStaffName, time:new Date() };
      await runTransaction(db, async transaction=>{
        if((await transaction.get(closingRef)).exists()){ throw new Error("ALREADY_CLOSED"); }
        transaction.set(closingRef,payload);
      });
      hide("closeDayModal");
      alert("Day Closed ✅");
      closingsLoadedAt = 0;   // 下次打开 Monthly Revenue 才重新读取
      loadDashboard();
    }catch(error){
      console.error(error);
      if(error.message === "ALREADY_CLOSED"){ hide("closeDayModal"); alert("今天已经结账过了，没有重复保存。"); }
      else{ alert("结账保存失败，请再试一次。"); }
    }finally{
      drawerBusy = false; updateCloseDiff();
    }
  });
}

window.allClosings = []; 

function renderClosingCards(list){
  let html = "";
  list.forEach(c=>{
    html += `
      <div class="closing-card">
        <strong>${escapeHTML(c.date)}</strong><br>
        Revenue: RM ${money(c.revenue)}<br>
        Discount: RM ${money(c.discount)}<br>
        Orders: ${c.orders}<br>
        Cash: RM ${money(c.cash)}<br>
        TNG: RM ${money(c.tng)}<br>
        Shopee / Grab: RM ${money(c.shopee)}
        ${c.countedCash != null ? `<br>备用金: RM ${money(c.openingFloat)}<br>应有现金: RM ${money(c.expectedCash)}<br>实点现金: RM ${money(c.countedCash)}<br>差额: RM ${money(c.cashDiff)}<br>结账人: ${escapeHTML(c.closedBy || "")}` : ""}
        <button onclick="deleteClosing('${c.id}')">Delete</button>
      </div>
    `;
  });
  return html;
}

let closingsLoadedAt = 0;

// 结账记录只在打开 Monthly Revenue 时才读取，5 分钟内不重复读取，并且只读最近 2 年
async function ensureClosingHistory(){
  if(Date.now() - closingsLoadedAt < 5 * 60 * 1000) return;
  try{ await loadClosingHistory(); }catch(error){ console.error(error); }
}

async function loadClosingHistory(){
  const since = new Date(); since.setFullYear(since.getFullYear() - 2);
  const snapshot = await getDocs(query(collection(db, "closings"), where("time",">=",since)));
  closingsLoadedAt = Date.now();
  let closings = [];
  snapshot.forEach((docSnap)=>{ closings.push({ id: docSnap.id, ...docSnap.data() }); });
  closings.sort((a, b)=> toDate(b.time) - toDate(a.time));
  allClosings = closings;

  // 1. 按年份分组
  let grouped = {};
  closings.forEach(c=>{
    const date = toDate(c.time);
    const year = date.getFullYear();
    const monthLabel = date.toLocaleString("default", { month: "long" });
    const inputFormat = `${year}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    
    if(!grouped[year]) grouped[year] = {};
    if(!grouped[year][monthLabel]) grouped[year][monthLabel] = { total: 0, inputVal: inputFormat };
    grouped[year][monthLabel].total += Number(c.revenue) || 0;
  });

  setHTML("closingHistory", renderClosingCards(closings));

  // 2. 渲染折叠面板
  let html = "";
  Object.keys(grouped).sort((a,b)=>b-a).forEach((year, index) => {
    // 默认打开最近的一年
    const openAttr = index === 0 ? 'open' : '';
    html += `
      <details style="margin-bottom: 10px; border: 1px solid #ddd; border-radius: 8px; padding: 5px;" ${openAttr}>
        <summary style="cursor:pointer; font-weight:bold; padding: 10px; background:#f9f9f9; border-radius: 4px;">
          📅 ${year} Revenue Records
        </summary>
        <div style="padding: 10px 0;">
    `;
    
    Object.entries(grouped[year]).forEach(([month, data]) => {
      html += `
        <div class="closing-card" style="cursor:pointer; background:#fff; border-left: 4px solid #1976d2; padding: 10px; margin-bottom: 8px; border: 1px solid #eee;" onclick="openMonthlyReport('${data.inputVal}', '${month} ${year}')">
          <strong>${month} ${year}</strong><br>
          Total: RM ${money(data.total)}<br>
          <small style="color:#1976d2; font-weight:bold;">👉 Click for Report</small>
        </div>
      `;
    });
    html += `</div></details>`;
  });
  
  setHTML("monthlyRevenueList", html);
}

if($("closingSearch")){
  $("closingSearch").addEventListener("input", (e)=>{
    const val = e.target.value.toLowerCase();
    const filtered = allClosings.filter(c => c.date.toLowerCase().includes(val));
    setHTML("closingHistory", renderClosingCards(filtered));
  });
}

window.deleteClosing = async function(id){
  const ok = confirm("Delete this closing record?");
  if(!ok) return;
  await deleteDoc(doc(db, "closings", id));
  loadClosingHistory();
};

if($("openMonthlyBtn")){ $("openMonthlyBtn").addEventListener("click", () => { show("monthlyModal"); ensureClosingHistory(); }); }
if($("closeMonthlyBtn")){ $("closeMonthlyBtn").addEventListener("click", () => hide("monthlyModal")); }

window.openMonthlyReport = async function(monthValue, monthLabel) {
  $("reportMonth").value = monthValue;
  setText("reportMonthTitle", monthLabel + " Report");
  await generateMonthlyReport();
  show("monthlyReportModal");
};

async function generateMonthlyReport(){
  const monthValue = $("reportMonth").value;
  if(!monthValue) return;
  const [year, month] = monthValue.split("-").map(Number);
  const rangeStart = new Date(year, month - 1, 1);
  const rangeEnd = new Date(year, month, 1);

  const closingsSnap = await getDocs(query(collection(db, "closings"), where("time",">=",rangeStart), where("time","<",rangeEnd)));
  let revenue = 0; let totalOrders = 0; let discount = 0;
  let cash = 0; let tng = 0; let shopee = 0;

  closingsSnap.forEach(docSnap=>{
    const c = docSnap.data();
    const d = toDate(c.time);
    if(d.getFullYear() === year && (d.getMonth() + 1) === month){
      revenue += Number(c.revenue) || 0;
      discount += Number(c.discount) || 0;
      totalOrders += Number(c.orders) || 0;
      cash += Number(c.cash) || 0;
      tng += Number(c.tng) || 0;
      shopee += Number(c.shopee) || 0;
    }
  });

  const ordersSnap = await getDocs(query(collection(db, "orders"), where("time",">=",rangeStart), where("time","<",rangeEnd)));
  let top = {};
  ordersSnap.forEach(docSnap=>{
    const order = docSnap.data();
    const d = toDate(order.time);
    if(d.getFullYear() === year && (d.getMonth() + 1) === month){
      const itemsArray = order.items || order.cart || []; 
      itemsArray.forEach(item => {
        const itemName = item.name || item.title || item.productName || item.product || (typeof item === 'string' ? item : "Unknown Item");
        const itemQty = Number(item.qty || item.quantity || item.count) || 1;
        top[itemName] = (top[itemName] || 0) + itemQty;
      });
    }
  });

  const top3 = Object.entries(top).sort((a,b)=>b[1]-a[1]).slice(0,3);

  $("monthlyReportContent").innerHTML = `
    <h3>Total Revenue</h3>
    <p>RM ${money(revenue)}</p>
    
    <div class="payment-breakdown" style="background: #f4f8f4; padding: 10px; border-radius: 6px; margin-top: -10px; margin-bottom: 20px; border-left: 4px solid #4caf50; font-size: 14px; line-height: 1.6;">
      <div>💵 <strong>Cash:</strong> RM ${money(cash)}</div>
      <div>📱 <strong>TNG:</strong> RM ${money(tng)}</div>
      <div>🛍️ <strong>Shopee / Grab:</strong> RM ${money(shopee)}</div>
    </div>

    <h3>Total Orders</h3>
    <p>${totalOrders}</p>
    
    <h3>Total Discount</h3>
    <p>RM ${money(discount)}</p>
    
    <hr>
    <h3>Top Selling Items</h3>
    ${top3.map((item,index)=>`
      <div class="top-selling-item" style="font-size: 16px; padding: 5px 0; border-bottom: 1px dashed #ccc; display: flex; justify-content: space-between;">
        <span class="top-selling-name">${index+1}. ${item[0]}</span>
        <span class="top-selling-qty" style="font-weight: bold; color: #d32f2f;">x${item[1]}</span>
      </div>
    `).join("") || '<div class="top-selling-item">-</div>'}
  `;
}

if($("closeReportBtn")){ $("closeReportBtn").addEventListener("click", () => hide("monthlyReportModal")); }

if($("downloadReportBtn")){
  $("downloadReportBtn").addEventListener("click", () => {
    const reportContent = $("monthlyReportContent").innerHTML;
    const monthTitle = $("reportMonthTitle").innerText;
    const printWindow = window.open("", "_blank");
    printWindow.document.write(`
      <html>
      <head>
        <title>${monthTitle} Report</title>
        <style>
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          body { 
            font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; 
            padding: 30px; 
            color: #222; 
            line-height: 1.6;
            max-width: 800px;
            margin: 0 auto;
          }
          h2 { 
            text-align: center; 
            border-bottom: 2px solid #000; 
            padding-bottom: 15px; 
            margin-bottom: 30px; 
            font-size: 24px;
          }
          h3 { 
            font-size: 14px; 
            color: #666; 
            text-transform: uppercase; 
            letter-spacing: 1px;
            margin-top: 25px; 
            margin-bottom: 5px; 
            border-bottom: 1px solid #eee; 
            padding-bottom: 5px; 
          }
          p { 
            font-size: 20px; 
            font-weight: bold; 
            margin: 0 0 15px 0; 
            color: #000; 
          }
        </style>
      </head>
      <body>
        <h2>📊 ${monthTitle} Report</h2>
        ${reportContent}
        <script>
          window.onload = function() { 
            setTimeout(() => { 
              window.print(); 
              setTimeout(() => { window.close(); }, 500); 
            }, 300); 
          };
        <\/script>
      </body>
      </html>
    `);
    printWindow.document.close();
  });
}

// ---------- CASH CHANGE ----------
let cashDueCents = 0;
let cashOnConfirm = null;   // null = 订单已保存，只用来算找零
let cashBusy = false;

function toCents(value){ return Math.round((Number(value) || 0) * 100); }

function updateCashChange(){
  const entered = getValue("cashReceived") !== "";
  const diff = toCents(getValue("cashReceived")) - cashDueCents;
  const short = entered && diff < 0;
  setText("cashChangeLabel", short ? "还差" : "找零");
  setText("cashChange", money(entered ? Math.abs(diff) / 100 : 0));
  if($("cashChange")) $("cashChange").closest(".cash-row").classList.toggle("short",short);
  if($("cashConfirmBtn")) $("cashConfirmBtn").disabled = cashBusy || (cashOnConfirm !== null && (!entered || diff < 0));
}

function openCashModal(due,onConfirm){
  cashDueCents = toCents(due);
  cashOnConfirm = onConfirm;
  setText("cashDue", money(cashDueCents / 100));
  setValue("cashReceived","");
  setText("cashConfirmBtn", onConfirm ? "确认收款" : "完成");
  setVisible("cashCancelBtn", onConfirm !== null);

  // 快捷金额：刚好，以及大于应收的常见纸币
  const amounts = [cashDueCents, ...[5,10,20,50,100].map(v=>v * 100).filter(v=>v > cashDueCents)];
  setHTML("cashQuick", amounts.map((cents,index)=>`
    <button type="button" data-cents="${cents}">${index === 0 ? "刚好" : "RM " + cents / 100}</button>
  `).join(""));
  document.querySelectorAll("#cashQuick button").forEach(button=>{
    button.addEventListener("click",()=>{
      setValue("cashReceived", money(Number(button.dataset.cents) / 100));
      updateCashChange();
    });
  });

  updateCashChange();
  show("cashModal");
}

if($("cashReceived")){ $("cashReceived").addEventListener("input",updateCashChange); }
if($("cashCancelBtn")){ $("cashCancelBtn").addEventListener("click",()=>{ if(!cashBusy) hide("cashModal"); }); }
if($("cashConfirmBtn")){
  $("cashConfirmBtn").addEventListener("click",async()=>{
    if(cashBusy) return;
    if(!cashOnConfirm){ hide("cashModal"); return; }
    const received = toCents(getValue("cashReceived"));
    if(received < cashDueCents) return;

    cashBusy = true; updateCashChange();
    try{
      await cashOnConfirm({ cashReceived:received / 100, change:(received - cashDueCents) / 100 });
      hide("cashModal");
    }catch(error){
      console.error(error); alert("订单保存失败，请检查网络后再试。");
    }finally{
      cashBusy = false; updateCashChange();
    }
  });
}

// ---------- QR ORDER SOUND ----------
let audioContext = null;
let soundOn = true;
try{ soundOn = localStorage.getItem("matchalogyPosSound") !== "off"; }catch{}

function soundReady(){ return audioContext !== null && audioContext.state === "running"; }

function renderSoundButton(){
  setText("soundToggleBtn", !soundOn ? "🔕 提示音：关" : soundReady() ? "🔔 提示音：开" : "🔈 点一下启用提示音");
}

// 浏览器规定：要先点过页面，才能播放声音
async function unlockAudio(){
  const AudioClass = window.AudioContext || window.webkitAudioContext;
  if(!AudioClass) return;
  if(!audioContext){
    audioContext = new AudioClass();
    audioContext.onstatechange = renderSoundButton;
  }
  if(audioContext.state !== "running"){
    try{ await audioContext.resume(); }catch(error){ console.error(error); }
  }
  renderSoundButton();
}

function playOrderSound(){
  if(!soundOn || !soundReady()) return;
  const start = audioContext.currentTime;
  [0,0.22,0.6,0.82].forEach((delay,index)=>{
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.frequency.value = index % 2 ? 1175 : 880;
    gain.gain.setValueAtTime(0.0001,start + delay);
    gain.gain.exponentialRampToValueAtTime(0.5,start + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001,start + delay + 0.2);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start(start + delay);
    oscillator.stop(start + delay + 0.22);
  });
}

document.addEventListener("click",event=>{
  if(event.target.id !== "soundToggleBtn") unlockAudio();
},true);

if($("soundToggleBtn")){
  $("soundToggleBtn").addEventListener("click",async()=>{
    if(soundOn && !soundReady()){ await unlockAudio(); playOrderSound(); return; }
    soundOn = !soundOn;
    try{ localStorage.setItem("matchalogyPosSound", soundOn ? "on" : "off"); }catch{}
    if(soundOn){ await unlockAudio(); playOrderSound(); }
    renderSoundButton();
  });
}
renderSoundButton();

// ---------- SECURE QR PENDING ORDERS ----------
function startPendingOrdersListener(){
  if(pendingUnsubscribe){ pendingUnsubscribe(); }
  let firstSnapshot = true;
  pendingUnsubscribe = onSnapshot(query(collection(db,"pendingOrders"), where("status","==","pending")), snapshot=>{
    // 刚打开页面时已经在等的订单不响，之后进来的才响
    const hasNewOrder = !firstSnapshot && snapshot.docChanges().some(change=>change.type === "added" && change.doc.data().status === "pending");
    firstSnapshot = false;
    if(hasNewOrder) playOrderSound();
    const pendingList = [];
    snapshot.forEach(docSnap=>{ const order = docSnap.data(); if(order.status === "pending"){ pendingList.push({ id:docSnap.id, ...order }); } });
    pendingList.sort((a,b)=> toDate(b.createdAt) - toDate(a.createdAt));
    renderPendingOrders(pendingList);
  }, error=>{ console.error(error); setHTML("pendingOrdersList", "<p>Unable to load QR orders.</p>"); });
}

function fulfillmentHTML(order){
  if(order.fulfillment !== "delivery") return "";
  return `<div class="delivery-tag">🛵 DELIVERY · runner fee 顾客承担<br>${escapeHTML(order.deliveryAddress || "")}</div>`;
}

function renderPendingOrders(list){
  setText("pendingOrderCount", list.length);
  let html = "";
  list.forEach(order=>{
    const itemsHTML = (order.items || []).map(item=>`
        <div><strong>${escapeHTML(item.nameSnapshot || "Product")} x${Number(item.qty) || 1}</strong>
          ${item.milk || item.ice || item.sweet ? `<small><br>${[item.milk, item.ice, item.sweet].filter(Boolean).map(escapeHTML).join(" · ")}</small>` : ""}
          ${item.addonName && item.addonName !== "None" ? `<small><br>${escapeHTML(item.addonName)}</small>` : ""}
          ${item.note ? `<small><br>Note: ${escapeHTML(item.note)}</small>` : ""}
        </div>
      `).join("");
    html += `
      <div class="pending-order-card">
        <div class="pending-order-header"><span>${escapeHTML(order.customerOrderNo || "QR")}</span><span>Est. RM ${money(order.estimatedTotal)}</span></div>
        ${fulfillmentHTML(order)}
        <div class="pending-customer">${order.fulfillment === "delivery" ? "Customer" : "Pickup"}: <strong>${escapeHTML(order.customerName || "")}</strong>${order.customerPhone ? `<br>Phone: ${escapeHTML(order.customerPhone)}` : ""}</div>
        <div class="pending-items">${itemsHTML}</div>
        ${order.note ? `<div class="pending-customer">Order Note: ${escapeHTML(order.note)}</div>` : ""}
        <div class="pending-actions">
          <button onclick="acceptPendingOrder('${order.id}')">Accept & Pay</button>
          <button class="reject-pending-btn" onclick="rejectPendingOrder('${order.id}')">Reject</button>
        </div>
      </div>
    `;
  });
  setHTML("pendingOrdersList", html || "<p>No pending QR orders.</p>");
}

// ---------- 预备中：所有已付款、还没做好的订单 ----------
function startPreparingListener(){
  if(preparingUnsubscribe){ preparingUnsubscribe(); }
  preparingUnsubscribe = onSnapshot(query(collection(db,"orders"), where("prepStatus","==","preparing")), snapshot=>{
    const list = [];
    snapshot.forEach(docSnap=>{ list.push({ id:docSnap.id, ...docSnap.data() }); });
    list.sort((a,b)=> toDate(a.time) - toDate(b.time));   // 先下单的排前面
    renderPreparingOrders(list);
  }, error=>{ console.error(error); setHTML("preparingOrdersList", "<p>Unable to load orders.</p>"); });
}

function renderPreparingOrders(list){
  setText("preparingOrderCount", list.length);
  setHTML("preparingOrdersList", list.map(order=>{
    const itemsHTML = (order.items || []).map(item=>{
      const options = [item.milk, item.ice, item.sweet, item.addon !== "None" ? item.addon : ""].filter(Boolean);
      return `
        <div class="prep-item">
          <strong>${escapeHTML(item.name)} x${Number(item.qty) || 1}</strong>
          ${options.length ? `<div>${options.map(escapeHTML).join(" · ")}</div>` : ""}
          ${item.note ? `<div class="prep-note">备注: ${escapeHTML(item.note)}</div>` : ""}
        </div>
      `;
    }).join("");
    return `
      <div class="pending-order-card">
        <div class="pending-order-header">
          <span>#${escapeHTML(order.orderNo || "")}${order.customerOrderNo ? ` · ${escapeHTML(order.customerOrderNo)}` : ""}</span>
          <span>${toDate(order.time).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</span>
        </div>
        ${fulfillmentHTML(order)}
        ${order.customerName || order.customerPhone ? `<div class="pending-customer">${escapeHTML(order.customerName || "")} ${escapeHTML(order.customerPhone || "")}</div>` : ""}
        <div class="pending-items">${itemsHTML}</div>
        ${order.note ? `<div class="prep-note">订单备注: ${escapeHTML(order.note)}</div>` : ""}
        <button onclick="markOrderDone('${order.id}')">完成</button>
      </div>
    `;
  }).join("") || "<p>没有预备中的订单</p>");
}

window.markOrderDone = async function(id){
  try{
    await updateDoc(doc(db,"orders",id), { prepStatus:"done", doneAt:serverTimestamp() });
  }catch(error){
    console.error(error); alert("更新失败，请再试一次。");
  }
};

window.acceptPendingOrder = async function(id){
  const answer = prompt("Payment Method: Cash / TNG / Shopee / Grab", "TNG");
  if(answer === null){ return; }
  const payment = paymentValue(answer);
  const allowedPayments = ["Cash", "TNG", "Shopee"];
  if(!allowedPayments.includes(payment)){ alert("Please enter Cash, TNG, Shopee or Grab."); return; }

  const pendingRef = doc(db,"pendingOrders",id);
  const officialOrderRef = doc(collection(db,"orders"));
  const orderNo = newOrderNo();

  let finalTotal = 0;
  try{
    await runTransaction(db, async transaction=>{
        const pendingSnap = await transaction.get(pendingRef);
        if(!pendingSnap.exists()){ throw new Error("QR order no longer exists."); }
        const pending = pendingSnap.data();
        if(pending.status !== "pending"){ throw new Error("This order has already been handled."); }
        const pendingItems = pending.items || [];
        if(pendingItems.length === 0 || pendingItems.length > 30){ throw new Error("Invalid QR order."); }

        const officialItems = []; let subtotal = 0;
        for(const item of pendingItems){
          const productRef = doc(db, "products", String(item.productId));
          const productSnap = await transaction.get(productRef);
          if(!productSnap.exists()){ throw new Error("A product is no longer available."); }
          const product = productSnap.data();
          if(product.available === false){ throw new Error(`${product.name} is sold out.`); }

          const quantity = Math.min(20, Math.max(1, Number(item.qty) || 1));
          const config = getProductModifierConfig(product);
          const requestedAddonCode = String(item.addonCode || "0");
          const addon = config.showAddon ? config.addonOptions.find(option=>String(option.value) === requestedAddonCode) || config.addonOptions.find(option=>Number(option.price) === 0) || {value:"0",label:"None",price:0} : {value:"0",label:"None",price:0};
          const allowedValue = (value,options,enabled)=>{ if(!enabled) return ""; const text = String(value || "").slice(0,40); return options.some(option=>String(option.value) === text) ? text : ""; };
          const unitPrice = (Number(product.price) || 0) + (Number(addon.price) || 0);

          officialItems.push({
            productId:productSnap.id, name:product.name || "Product", price:unitPrice, qty:quantity,
            milk:allowedValue(item.milk,config.milkOptions,config.showMilk), ice:allowedValue(item.ice,config.iceOptions,config.showIce),
            sweet:allowedValue(item.sweet,config.sweetOptions,config.showSweet), addon:addon.label, addonCode:String(addon.value),
            note:config.showNote ? String(item.note || "").slice(0,200) : ""
          });
          subtotal += unitPrice * quantity;
        }

        finalTotal = subtotal;
        transaction.set(officialOrderRef, {
            orderNo, items:officialItems, subtotal, discount:0, total:subtotal, payment, note: String(pending.note || "").slice(0,300),
            source:"QR", prepStatus:"preparing", staffName:currentStaffName, staffUid:auth.currentUser?.uid || "", customerName: String(pending.customerName || "").slice(0,50), customerPhone: String(pending.customerPhone || "").slice(0,30),
            fulfillment: pending.fulfillment === "delivery" ? "delivery" : "pickup", deliveryAddress: pending.fulfillment === "delivery" ? String(pending.deliveryAddress || "").slice(0,200) : "", customerOrderNo: pending.customerOrderNo || "", customerOrderedAt: pending.createdAt || null, time: serverTimestamp()
        });
        transaction.update(pendingRef, {
            status:"accepted", payment, acceptedAt: serverTimestamp(), officialOrderNo: orderNo, officialOrderId: officialOrderRef.id, finalTotal: subtotal
        });
    });
    alert(`QR order accepted ✅\nOrder #${orderNo}\nTotal: RM ${money(finalTotal)}`);
    if(payment === "Cash") openCashModal(finalTotal,null);
    loadDashboard();
  }catch(error){
    console.error(error); alert(error.message || "Unable to accept this order.");
  }
}

window.rejectPendingOrder = async function(id){
  const reason = prompt("Reason for rejection", "Item unavailable");
  if(reason === null){ return; }
  await updateDoc(doc(db,"pendingOrders",id), { status:"rejected", rejectReason: String(reason).slice(0,200), rejectedAt: serverTimestamp() });
}

// ---------- STORE OPEN / CLOSED ----------
let storeOpenState = true;
function renderStoreStatusButton(){
  const button = $("storeStatusBtn");
  if(!button){ return; }
  button.classList.remove("store-open", "store-closed");
  if(storeOpenState){ button.classList.add("store-open"); button.innerText = "Store: Open"; }
  else{ button.classList.add("store-closed"); button.innerText = "Store: Closed"; }
}

async function loadStoreStatus(){
  try{
    const snapshot = await getDoc(doc(db,"settings","store"));
    if(snapshot.exists()){ storeOpenState = snapshot.data().open !== false; }else{ storeOpenState = true; }
    renderStoreStatusButton();
  }catch(error){
    console.error(error); const button = $("storeStatusBtn"); if(button){ button.innerText = "Status Error"; }
  }
}

if($("storeStatusBtn")){
  $("storeStatusBtn").addEventListener("click",async()=>{
    if(!["owner","manager"].includes(currentStaffRole)){ alert("Only owner or manager can change store status."); return; }
    const button = $("storeStatusBtn"); const newStatus = !storeOpenState;
    button.disabled = true; button.innerText = "Updating...";
    try{
      await setDoc(doc(db,"settings","store"), { open:newStatus, updatedAt: serverTimestamp(), updatedBy: auth.currentUser ? auth.currentUser.uid : "" }, { merge:true });
      storeOpenState = newStatus; renderStoreStatusButton();
      alert(newStatus ? "Customer ordering is now OPEN." : "Customer ordering is now CLOSED.");
    }catch(error){
      console.error(error); alert("Unable to change store status."); renderStoreStatusButton();
    }finally{ button.disabled = false; }
  });
}

// ---------- STAFF AUTH ----------
async function startPOSForStaff(user){
  const staffSnap = await getDoc(doc(db,"users",user.uid));
  if(!staffSnap.exists()){ await signOut(auth); alert("This account is not registered as staff."); return; }
  const staff = staffSnap.data();
  const allowedRoles = ["owner", "manager", "cashier"];
  if(staff.active !== true || !allowedRoles.includes(staff.role)){ await signOut(auth); alert("This staff account is inactive."); return; }
  currentStaffRole = staff.role;
  document.body.classList.toggle("is-cashier", staff.role === "cashier");
  currentStaffName = String(staff.name || (user.email || "").split("@")[0] || "Staff");
  hide("staffLoginModal");

  if(appStarted){ return; }
  appStarted = true;

  loadProducts().then(ensureMenu).catch(error=>console.error(error));
  loadDashboard();
  startPendingOrdersListener();
  startPreparingListener();
  await loadStoreStatus();
}

if($("staffLoginBtn")){
  $("staffLoginBtn").addEventListener("click",async()=>{
    const email = getValue("staffEmail").trim();
    const password = getValue("staffPassword");
    setText("staffLoginError","");
    if(!email || !password){ setText("staffLoginError", "Please enter email and password."); return; }

    $("staffLoginBtn").disabled = true;
    $("staffLoginBtn").innerText = "Logging in...";
    try{
      await signInWithEmailAndPassword(auth, email, password);
    }catch(error){
      console.error(error); setText("staffLoginError", "Login failed. Check your email and password.");
    }finally{
      $("staffLoginBtn").disabled = false; $("staffLoginBtn").innerText = "Log In";
    }
  });
}

if($("logoutBtn")){
  $("logoutBtn").addEventListener("click",async()=>{
    if(pendingUnsubscribe){ pendingUnsubscribe(); pendingUnsubscribe = null; }
    if(preparingUnsubscribe){ preparingUnsubscribe(); preparingUnsubscribe = null; }
    if(todayUnsubscribe){ todayUnsubscribe(); todayUnsubscribe = null; }
    appStarted = false; currentStaffRole = "";
    await signOut(auth);
  });
}

onAuthStateChanged(auth, async user=>{
  if(user){
    try{ await startPOSForStaff(user); }
    catch(error){ console.error(error); await signOut(auth); show("staffLoginModal"); }
  }else{
    show("staffLoginModal");
  }
});

// ---------- SALES RANKING（点开才读取，结果缓存 5 分钟）----------
const rankingLoadedAt = { month:0, all:0 };
const RANKING_TTL = 5 * 60 * 1000;

async function loadRanking(kind){
  if(Date.now() - rankingLoadedAt[kind] < RANKING_TTL) return;
  let source = collection(db,"orders");
  if(kind === "month"){
    const now = new Date();
    source = query(source, where("time",">=",new Date(now.getFullYear(), now.getMonth(), 1)));
  }
  const snapshot = await getDocs(source);
  const totals = {};
  snapshot.forEach(docSnap=>{
    (docSnap.data().items || []).forEach(item=>{ totals[item.name] = (totals[item.name] || 0) + (Number(item.qty) || 0); });
  });
  if(kind === "month"){ fullMonthSales = totals; setHTML("topSellingMonth", renderTopSelling(totals)); }
  else{ fullAllTimeSales = totals; setHTML("topSellingAllTime", renderTopSelling(totals)); }
  rankingLoadedAt[kind] = Date.now();
}

function renderSalesList(){
  const keyword = getValue("salesSearch").trim().toLowerCase();
  const source = currentSalesView === "all" ? fullAllTimeSales : fullMonthSales;
  const filtered = {};
  Object.entries(source).forEach(([name,qty])=>{ if(name.toLowerCase().includes(keyword)) filtered[name] = qty; });
  setHTML("allSalesList", renderFullSales(filtered));
}

async function showRanking(kind){
  currentSalesView = kind;
  if($("showMonthSalesBtn")) $("showMonthSalesBtn").classList.toggle("active", kind === "month");
  if($("showAllSalesBtn")) $("showAllSalesBtn").classList.toggle("active", kind === "all");
  setHTML("allSalesList","<div>读取中…</div>");
  try{
    await loadRanking(kind);
  }catch(error){
    console.error(error);
    setHTML("allSalesList","<div>读取失败，请稍后再试（可能是今天的读取额度已用完）。</div>");
    return;
  }
  if(currentSalesView === kind) renderSalesList();
}

if($("openSalesBtn")){ $("openSalesBtn").addEventListener("click",()=>{ show("salesModal"); showRanking("month"); }); }
if($("salesSearch")){ $("salesSearch").addEventListener("input",renderSalesList); }
if($("showMonthSalesBtn")){ $("showMonthSalesBtn").addEventListener("click",()=>showRanking("month")); }
if($("showAllSalesBtn")){ $("showAllSalesBtn").addEventListener("click",()=>showRanking("all")); }
if($("closeSalesBtn")){ $("closeSalesBtn").addEventListener("click",()=>{ hide("salesModal"); }); }
