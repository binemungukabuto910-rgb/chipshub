require("dotenv").config();

const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const app = express();
const port = process.env.PORT || 3000;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : undefined
});

const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use("/uploads", express.static(uploadDir));
app.use(express.static(path.join(__dirname, "public")));

app.set("trust proxy", 1);
app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || "change-this-secret-before-launch",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 12
  }
}));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype);
    cb(ok ? null : new Error("Only JPG, PNG, WEBP or GIF images are allowed."), ok);
  }
});

function requireAdmin(req, res, next) {
  if (!req.session.admin) return res.status(401).json({ error: "Please log in as an administrator." });
  next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session.admin) return res.status(401).json({ error: "Please log in." });
    if (!roles.includes(req.session.admin.role)) return res.status(403).json({ error: "You do not have permission for this action." });
    next();
  };
}
function cleanText(value, max = 250) {
  return String(value ?? "").trim().slice(0, max);
}
function validPhone(phone) {
  return /^[+0-9][0-9\s-]{7,18}$/.test(phone);
}

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, app: "BiteHub" });
  } catch {
    res.status(503).json({ ok: false, error: "Database unavailable" });
  }
});

app.get("/api/products", async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, name, description, category, price, image_url, available FROM products WHERE available = TRUE ORDER BY category, name"
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load products." });
  }
});

app.post("/api/orders", async (req, res) => {
  const name = cleanText(req.body.name, 100);
  const phone = cleanText(req.body.phone, 25);
  const location = cleanText(req.body.location, 250);
  const instructions = cleanText(req.body.instructions, 500);
  const items = Array.isArray(req.body.items) ? req.body.items : [];

  if (!name || !validPhone(phone) || !location || items.length < 1 || items.length > 30) {
    return res.status(400).json({ error: "Enter your name, a valid phone number, location and at least one product." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let total = 0;
    const checkedItems = [];
    for (const item of items) {
      const id = Number(item.productId);
      const quantity = Number(item.quantity);
      if (!Number.isInteger(id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
        throw new Error("One of the order items is invalid.");
      }
      const found = await client.query("SELECT id, name, price FROM products WHERE id=$1 AND available=TRUE", [id]);
      if (!found.rowCount) throw new Error("A selected product is no longer available. Please refresh the menu.");
      const product = found.rows[0];
      const unitPrice = Number(product.price);
      const lineTotal = unitPrice * quantity;
      total += lineTotal;
      checkedItems.push({ id: product.id, name: product.name, unitPrice, quantity, lineTotal });
    }

    const orderCode = "BH-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    const order = await client.query(
      `INSERT INTO orders (order_code, customer_name, phone, location, instructions, total)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, order_code, total, status, created_at`,
      [orderCode, name, phone, location, instructions, total]
    );
    for (const item of checkedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [order.rows[0].id, item.id, item.name, item.unitPrice, item.quantity, item.lineTotal]
      );
    }
    await client.query("COMMIT");
    res.status(201).json({ message: "Order request sent.", order: order.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: err.message || "Could not place order." });
  } finally {
    client.release();
  }
});

app.post("/api/orders/track", async (req, res) => {
  const code = cleanText(req.body.orderCode, 30).toUpperCase();
  const phone = cleanText(req.body.phone, 25);
  if (!code || !phone) return res.status(400).json({ error: "Enter your order code and phone number." });
  try {
    const result = await pool.query(
      `SELECT order_code, customer_name, total, status, admin_feedback, created_at, updated_at
       FROM orders WHERE order_code=$1 AND phone=$2`,
      [code, phone]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Order not found. Check the code and phone number." });
    const items = await pool.query(
      `SELECT product_name, unit_price, quantity, line_total FROM order_items
       WHERE order_id=(SELECT id FROM orders WHERE order_code=$1) ORDER BY id`,
      [code]
    );
    res.json({ ...result.rows[0], items: items.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not find this order." });
  }
});

app.post("/api/admin/login", loginLimiter, async (req, res) => {
  const email = cleanText(req.body.email, 160).toLowerCase();
  const password = String(req.body.password || "");
  try {
    const result = await pool.query("SELECT id, name, email, password_hash, role, active FROM admins WHERE email=$1", [email]);
    const admin = result.rows[0];
    if (!admin || !admin.active || !(await bcrypt.compare(password, admin.password_hash))) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    req.session.admin = { id: admin.id, name: admin.name, email: admin.email, role: admin.role };
    res.json({ admin: req.session.admin });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Login failed." });
  }
});

app.post("/api/admin/logout", requireAdmin, (req, res) => {
  req.session.destroy(() => res.json({ message: "Logged out." }));
});

app.get("/api/admin/me", (req, res) => res.json({ admin: req.session.admin || null }));

app.get("/api/admin/dashboard", requireAdmin, async (_req, res) => {
  try {
    const counts = await pool.query(`
      SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status='new')::int AS new,
      COUNT(*) FILTER (WHERE status='completed')::int AS completed,
      COALESCE(SUM(total) FILTER (WHERE status='completed'),0)::numeric AS sales
      FROM orders`);
    const orders = await pool.query(`
      SELECT id, order_code, customer_name, phone, location, total, status, admin_feedback, created_at
      FROM orders ORDER BY created_at DESC LIMIT 100`);
    res.json({ stats: counts.rows[0], orders: orders.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load dashboard." });
  }
});

app.get("/api/admin/products", requireAdmin, async (_req, res) => {
  const result = await pool.query("SELECT * FROM products ORDER BY created_at DESC");
  res.json(result.rows);
});

app.post("/api/admin/products", requireRole("super_admin", "manager"), upload.single("image"), async (req, res) => {
  const name = cleanText(req.body.name, 120);
  const category = cleanText(req.body.category, 60) || "Other";
  const description = cleanText(req.body.description, 500);
  const price = Number(req.body.price);
  if (!name || !Number.isFinite(price) || price < 0) return res.status(400).json({ error: "Enter a product name and valid price." });
  const imageUrl = req.file ? `/uploads/${req.file.filename}` : cleanText(req.body.image_url, 500);
  try {
    const result = await pool.query(
      `INSERT INTO products (name, description, category, price, image_url)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [name, description, category, price, imageUrl]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not save product." });
  }
});

app.put("/api/admin/products/:id", requireRole("super_admin", "manager"), upload.single("image"), async (req, res) => {
  const id = Number(req.params.id);
  const name = cleanText(req.body.name, 120);
  const category = cleanText(req.body.category, 60) || "Other";
  const description = cleanText(req.body.description, 500);
  const price = Number(req.body.price);
  if (!Number.isInteger(id) || !name || !Number.isFinite(price) || price < 0) return res.status(400).json({ error: "Invalid product details." });
  try {
    const old = await pool.query("SELECT image_url FROM products WHERE id=$1", [id]);
    if (!old.rowCount) return res.status(404).json({ error: "Product not found." });
    const imageUrl = req.file ? `/uploads/${req.file.filename}` : (req.body.image_url ?? old.rows[0].image_url);
    const result = await pool.query(
      `UPDATE products SET name=$1, description=$2, category=$3, price=$4, image_url=$5,
       available=$6, updated_at=NOW() WHERE id=$7 RETURNING *`,
      [name, description, category, price, imageUrl, req.body.available !== "false", id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not update product." });
  }
});

app.delete("/api/admin/products/:id", requireRole("super_admin"), async (req, res) => {
  const result = await pool.query("DELETE FROM products WHERE id=$1 RETURNING id", [Number(req.params.id)]);
  if (!result.rowCount) return res.status(404).json({ error: "Product not found." });
  res.json({ message: "Product deleted." });
});

app.patch("/api/admin/orders/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const allowed = ["new", "accepted", "preparing", "ready", "out_for_delivery", "completed", "cancelled"];
  const status = cleanText(req.body.status, 30);
  const feedback = cleanText(req.body.feedback, 500);
  if (!Number.isInteger(id) || !allowed.includes(status)) return res.status(400).json({ error: "Invalid order update." });
  const result = await pool.query(
    "UPDATE orders SET status=$1, admin_feedback=$2, updated_at=NOW() WHERE id=$3 RETURNING order_code, status, admin_feedback",
    [status, feedback, id]
  );
  if (!result.rowCount) return res.status(404).json({ error: "Order not found." });
  res.json(result.rows[0]);
});

app.get("/api/admin/admins", requireRole("super_admin"), async (_req, res) => {
  const result = await pool.query("SELECT id, name, email, role, active, created_at FROM admins ORDER BY created_at DESC");
  res.json(result.rows);
});

app.post("/api/admin/admins", requireRole("super_admin"), async (req, res) => {
  const name = cleanText(req.body.name, 100);
  const email = cleanText(req.body.email, 160).toLowerCase();
  const password = String(req.body.password || "");
  const role = ["manager", "staff"].includes(req.body.role) ? req.body.role : "staff";
  if (!name || !email.includes("@") || password.length < 10) {
    return res.status(400).json({ error: "Enter a name, valid email and password of at least 10 characters." });
  }
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      "INSERT INTO admins (name,email,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id,name,email,role,active",
      [name, email, hash, role]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "That email is already registered." });
    console.error(err);
    res.status(500).json({ error: "Could not create administrator." });
  }
});

app.patch("/api/admin/admins/:id", requireRole("super_admin"), async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.session.admin.id) return res.status(400).json({ error: "You cannot disable your own account here." });
  const active = req.body.active === true;
  const result = await pool.query("UPDATE admins SET active=$1 WHERE id=$2 AND role <> 'super_admin' RETURNING id,active", [active, id]);
  if (!result.rowCount) return res.status(404).json({ error: "Staff administrator not found." });
  res.json(result.rows[0]);
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

async function bootstrap() {
  await pool.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD && process.env.ADMIN_NAME) {
    const existing = await pool.query("SELECT id FROM admins WHERE email=$1", [process.env.ADMIN_EMAIL.toLowerCase()]);
    if (!existing.rowCount) {
      const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
      await pool.query(
        "INSERT INTO admins (name,email,password_hash,role) VALUES ($1,$2,$3,'super_admin')",
        [process.env.ADMIN_NAME, process.env.ADMIN_EMAIL.toLowerCase(), hash]
      );
      console.log("Initial super administrator created.");
    }
  }
  app.listen(port, "0.0.0.0", () => console.log(`BiteHub listening on ${port}`));
}

bootstrap().catch(err => {
  console.error("Startup failed:", err);
  process.exit(1);
});
