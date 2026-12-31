# BiteHub — food ordering web app

A starter full-stack application for a small food business. Customers can browse products, build a cart, submit an order and track it using an order code plus phone number. Admins can manage products, orders, feedback and staff accounts.

## Stack

- Node.js + Express
- PostgreSQL
- HTML, CSS and vanilla JavaScript
- Express sessions stored in PostgreSQL
- Multer for product image uploads

## Run locally

1. Install Node.js 20 or newer and PostgreSQL.
2. Create a database named `bitehub`.
3. Copy `.env.example` to `.env` and edit the values.
4. In a terminal, run:

   ```bash
   npm install
   npm start
   ```

5. Open `http://localhost:3000`.

The server creates the tables automatically on startup and creates the first super-admin if `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set and the email does not already exist.

## Railway deployment

1. Create a Railway account at https://railway.com/.
2. Create a new project and add a PostgreSQL database.
3. Upload this project to a GitHub repository.
4. In Railway, choose **New → GitHub Repo** and select the repository.
5. In the app service Variables, add:
   - `DATABASE_URL` = reference the PostgreSQL service's `DATABASE_URL` variable using Railway's variable picker.
   - `SESSION_SECRET` = a long, random secret (at least 32 random characters).
   - `ADMIN_NAME` = your name.
   - `ADMIN_EMAIL` = your admin email.
   - `ADMIN_PASSWORD` = a strong unique password (at least 12 characters recommended).
   - `NODE_ENV` = `production`.
   - `UPLOAD_DIR` = `/app/uploads`.
6. Add a Railway Volume to the app service and mount it at `/app/uploads`. This keeps uploaded product images between deployments/restarts.
7. Set the app service start command to `npm start` if Railway does not detect it automatically.
8. Deploy. Open the generated public domain and visit `/api/health` to check the app and database.
9. Sign in using the initial admin email and password. Add products and then test an order from a separate browser/private window.
10. After confirming the initial admin can sign in, store the password securely. Do not share it.

## Important deployment notes

- The app must have a PostgreSQL database attached. Do not use a local SQLite file.
- Product image files are stored on the mounted Railway volume. Without the volume, uploads may be lost when the container is replaced.
- Browser notifications in this starter are shown while the admin dashboard is open. True background phone push notifications require HTTPS, a service worker, push subscription storage and a push delivery service (for example Firebase Cloud Messaging). That is a next implementation step, not included in this starter.
- The first version has order tracking using the order code and phone number. It does not send SMS or WhatsApp automatically.
- Add CSRF protection, email/phone verification, audit logs, backups, privacy notice and a tested payment integration before handling significant live business volume.
- Check local privacy and consumer-protection requirements before launch.

## Roles

- `super_admin`: can manage products, create/disable staff accounts and manage orders.
- `manager`: can manage products and orders.
- `staff`: can view/update orders.

## Currency

The interface displays TZS. Product prices are stored as numeric values in PostgreSQL. Enter prices in Tanzanian shillings.

## API overview

- `GET /api/products`
- `POST /api/orders`
- `POST /api/orders/track`
- `POST /api/admin/login`
- `GET /api/admin/dashboard`
- `GET /api/admin/products`
- `POST /api/admin/products`
- `PUT /api/admin/products/:id`
- `PATCH /api/admin/orders/:id`
- `GET /api/admin/admins` (super admin)
- `POST /api/admin/admins` (super admin)
