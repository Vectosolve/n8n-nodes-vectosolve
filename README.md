# n8n-nodes-vectosolve

An [n8n](https://n8n.io) community node for [VectoSolve](https://vectosolve.com) — AI image-to-vector conversion.

One node, four operations:

| Operation | What it does | API cost* |
|---|---|---|
| **Vectorize Image** | Turns a photo, logo, or drawing into a clean SVG. Modes for Laser, Cricut, and Embroidery; can also return a machine-ready **DXF** file. | 0.20 credits |
| **Remove Background** | Removes the background, returns a transparent PNG. | 0.07 credits |
| **Upscale Image** | Crisp AI upscaling to a higher resolution. | 0.15 credits |
| **Generate SVG** | Creates a brand-new SVG from a text prompt (8 vector styles, 3 sizes). | 0.25 credits |

\* Credits are deducted from your VectoSolve account per call. If a conversion comes back empty, the API refunds the call automatically (HTTP 422 with `refunded: true`) — the node tells you explicitly that you were not charged.

Result files are always attached as **binary data** on the output item, so you can pipe them straight into Google Drive, Dropbox, email, FTP, etc. For Remove Background and Upscale, the API returns a signed URL that expires after ~1 hour — the node downloads the file immediately and attaches it, so the expiry never bites you.

## Installation

### Via the n8n GUI (recommended)

1. In n8n, open **Settings → Community Nodes**.
2. Click **Install a community node**.
3. Enter `n8n-nodes-vectosolve`, tick the risk acknowledgement, and click **Install**.
4. The **VectoSolve** node now appears in the node picker.

> Community nodes require a self-hosted n8n instance (or n8n Cloud with verified community nodes enabled, once this package is verified).

### Via npm (self-hosted, manual)

```bash
cd ~/.n8n/nodes   # or your custom nodes dir
npm install n8n-nodes-vectosolve
```

Restart n8n afterwards.

## Credential setup

1. Create a free account at [vectosolve.com](https://vectosolve.com) and generate an API key at [vectosolve.com/dashboard/api-keys](https://vectosolve.com/dashboard/api-keys) — it starts with `vs_`.
2. In n8n, add a **VectoSolve API** credential and paste the key.
3. Click **Test** — the connection test is **zero-cost** (it sends an intentionally incomplete request that the API rejects *before* any credit deduction, which proves the key is valid without charging anything).

API operations consume the credits on your VectoSolve account. Top up or pick a volume plan at [vectosolve.com/business](https://vectosolve.com/business).

## Example workflow

Vectorize every image dropped in a folder and save the SVG to Google Drive:

1. **Local File Trigger** (or Dropbox/Drive trigger) — watch a folder for new images.
2. **Read Binary File** — load the image into the `data` binary field.
3. **VectoSolve** — operation *Vectorize Image*, Image Input *Binary File*, Mode *Laser*, Output Format *SVG + DXF*.
4. **Google Drive → Upload** — upload the `data` binary (the SVG). Add a second upload for the `dxf` binary field if you requested DXF.

Other quick ideas:

- **Etsy/POD pipeline**: form upload → Remove Background → Vectorize (Cricut mode) → email the SVG to the customer.
- **Content pipeline**: RSS/schedule trigger → Generate SVG from a prompt → post to your CMS.

### Error behavior (honest by design)

- **401** — the API key is invalid: fix the credential.
- **402** — insufficient credits: the node says so and points to vectosolve.com/business.
- **422 with `refunded: true`** — the AI produced an empty result; **you were not charged** (auto-refund) and the error message says so.
- **429** — rate limited; temporary. Enable **Retry On Fail** in the node settings to retry automatically.

## Publishing (maintainer notes)

From this folder:

```bash
npm install
npm run build        # tsc + icon copy into dist/
npm login            # one-time, as the npm account that owns the package
npm publish --access public
```

`prepublishOnly` re-runs the build automatically, and only `dist/` is published (see `files` in package.json).

**n8n verified community node**: after publishing, you can submit the package for verification so it becomes installable on n8n Cloud — see the checklist at https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/ (requirements: MIT license, no runtime dependencies — this package has none — and the `n8n-community-node-package` keyword, already set). A public GitHub repository for the package is expected for the submission; create one and add its URL to the `repository` field in `package.json` before submitting.

## Compatibility

- Requires Node.js >= 18.10 and n8n 1.x.
- No runtime dependencies (uses n8n's built-in request helpers only).

## Resources

- [VectoSolve API docs](https://vectosolve.com/developers)
- [OpenAPI spec](https://vectosolve.com/openapi.json)
- [n8n community nodes docs](https://docs.n8n.io/integrations/community-nodes/)

## License

[MIT](LICENSE)
