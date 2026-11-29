# Cloud Firestore, accessed only from the server

Data lives in Cloud Firestore (Native mode) because a single family's usage fits the daily free quota and there is no instance to pay for while idle, unlike Cloud SQL. This ties ChoreDojo to Google Cloud: Firestore has no self-hostable production version, so it cannot run on a home server.

The database and the Cloud Run service live in `us-west1`. A Firestore database's location can never be changed; moving means exporting and importing into a new database.

Only the Cloud Run server reads and writes Firestore, using the Admin SDK. Browsers never connect to it, and security rules deny all client access. This keeps every money rule in one trusted place and avoids writing per-document security rules. It also means no Firestore realtime listeners in the browser, which would otherwise be the obvious way to get live updates.

## Considered options

- **Cloud SQL Postgres**: a better fit for a ledger, but about $10/month minimum even when idle.
- **SQLite on a volume**: portable, but Cloud Run's filesystem is ephemeral, and network volumes make SQLite locking unreliable.
