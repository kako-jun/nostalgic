# Counter Service API

## Overview

Traditional visitor counter that tracks visits across multiple time periods with nostalgic display styles.

## Actions

All actions accept GET with query parameters — you can run any of them straight from the browser address bar, like the old web. POST with a JSON body is also supported (body values take precedence over query parameters). The only exceptions are `batchGet`, `batchCreate`, `batchLookup`, and `batchSumByPrefix`, which require POST because they take array payloads. The base URL is `https://api.nostalgic.llll-ll.com`, so the paths below resolve to e.g. `https://api.nostalgic.llll-ll.com/visit?action=create&...`.

### create

Create a new counter.

```
GET /visit?action=create&url={URL}&token={TOKEN}&webhookUrl={WEBHOOK_URL}
```

**Parameters:**

- `url` (required): Target URL for counting
- `token` (required): Owner token (8-16 characters)
- `webhookUrl` (optional): Webhook URL for event notifications

**Response:**

```json
{
  "success": true,
  "id": "yoursite-a7b9c3d4",
  "url": "https://yoursite.com",
  "message": "Counter created successfully"
}
```

### increment

Count up the counter (automatic duplicate prevention).

```
GET /visit?action=increment&id={ID}&format={FORMAT}&theme={THEME}&type={TYPE}
```

**Parameters:**

- `id` (required): Public counter ID
- `format` (optional): Response format (`json` default, `image`, `text`)
- `theme` (optional): Visual style for image format (see get action for options)
- `type` (optional): Display type (`total` default, `today`, `week`, `month`)
- `digits` (optional): Zero-padding digits

**Response:**

- `format=json` (default): JSON with counter data
- `format=image`: SVG image (useful for GitHub README)
- `format=text`: Plain text number

```json
{
  "success": true,
  "data": {
    "id": "yoursite-a7b9c3d4",
    "total": 2,
    "today": 2,
    "yesterday": 0,
    "week": 2,
    "month": 2
  }
}
```

**GitHub README Example:**

```markdown
![visitors](https://api.nostalgic.llll-ll.com/visit?action=increment&id=YOUR_ID&format=image&theme=github)
```

### get

Get counter data or image.

#### Public Mode (by ID)

```
GET /visit?action=get&id={ID}&type={TYPE}&theme={THEME}&format={FORMAT}
```

**Parameters:**

- `id` (required): Public counter ID
- `type` (optional): Display type
  - `total` (default): Total count
  - `today`: Today's count
  - `yesterday`: Yesterday's count
  - `week`: Last 7 days
  - `month`: Last 30 days
- `theme` (optional): Visual style (for image format)
  - **Color themes (text-based):**
    - `light`: White background, dark text
    - `dark` (default): Dark background, light text
    - `retro`: Black background, green text (terminal style)
    - `kawaii`: Pink background, magenta text
    - `mom`: Beige background, brown text (MOTHER2 style)
    - `final`: Black background, gold text (Final Fantasy style)
  - **Badge themes (for GitHub README):**
    - `github`: Shields.io-style badge (compact, for README.md)
  - **Image themes (digit graphics):**
    - `mahjong`: Mahjong tile style (Chinese numerals)
    - `segment`: 7-segment LED display
    - `nixie`: Nixie tube style (orange glow)
    - `dots_f`: Pixel art style (FF5-like)
- `format` (optional): Response format
  - `json` (default): JSON data
  - `image`: SVG image
  - `text`: Plain text number (no styling)
- `digits` (optional): Zero-padding digits (only when specified, for both image and text formats)

**Response:**

- `format=image`: SVG image
- `format=text`: Plain text number
- `format=json`: JSON with counter data

#### Owner Mode (by URL + Token)

Get full settings including webhookUrl. Use `lookup` if you only need to know whether a counter exists for a URL and what its public ID is.

```
GET /visit?action=get&url={URL}&token={TOKEN}
```

**Parameters:**

- `url` (required): Target URL
- `token` (required): Owner token

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "yoursite-a7b9c3d4",
    "url": "https://yoursite.com",
    "total": 100,
    "today": 5,
    "yesterday": 10,
    "week": 42,
    "month": 100,
    "settings": {
      "webhookUrl": "https://hooks.example.com/notify"
    }
  }
}
```

### lookup

Look up the public counter ID for a URL without loading counter values or settings. This is intended for static site build scripts and integrations that only need to know whether the service exists.

```
GET /visit?action=lookup&url={URL}&token={TOKEN}
```

**Response (found and authorized):**

```json
{
  "success": true,
  "data": {
    "url": "https://yoursite.com",
    "exists": true,
    "authorized": true,
    "id": "yoursite-a7b9c3d4"
  }
}
```

**Response (not found):**

```json
{
  "success": true,
  "data": {
    "url": "https://missing.example",
    "exists": false
  }
}
```

**Response (found but token does not match):**

```json
{
  "success": true,
  "data": {
    "url": "https://yoursite.com",
    "exists": true,
    "authorized": false
  }
}
```

Invalid tokens are reported per item instead of returning request-level `403`, so batch clients can keep ordered results for every requested URL.

### batchLookup

Look up multiple counter URLs in request order. Missing URLs are included as `{ "exists": false }`; found URLs with a wrong token are included as `{ "exists": true, "authorized": false }`. A single request accepts up to 1000 URLs and internally chunks D1 queries to stay under SQLite bind limits.

```
POST /visit?action=batchLookup
Body: { "urls": ["https://a.example", "https://b.example"], "token": "your-token" }
```

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "url": "https://a.example",
      "exists": true,
      "authorized": true,
      "id": "a-a7b9c3d4"
    },
    {
      "url": "https://b.example",
      "exists": false
    }
  ]
}
```

### update

Update counter value and/or settings (owner only).

```
GET /visit?action=update&url={URL}&token={TOKEN}&value=12345&webhookUrl={WEBHOOK_URL}
```

**Parameters:**

- `url` (required): Target URL
- `token` (required): Owner token
- `value` (optional): New total value (0 or positive number)
- `webhookUrl` (optional): Webhook URL (empty string to remove)

Only specify the parameters you want to change. At least one of `value` or `webhookUrl` is required.

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "yoursite-a7b9c3d4",
    "total": 12345,
    "today": 0,
    "yesterday": 0,
    "week": 0,
    "month": 0
  }
}
```

### set

Deprecated: use `update` with `value` instead (owner only).

```
GET /visit?action=set&url={URL}&token={TOKEN}&value=12345
```

`url`, `token`, and `value` (0 or positive number) are required. The response has the same shape as `update`.

### delete

Delete a counter (owner only).

```
GET /visit?action=delete&url={URL}&token={TOKEN}
```

**Parameters:**

- `url` (required): Target URL
- `token` (required): Owner token

**Response:**

```json
{
  "success": true,
  "message": "Counter deleted"
}
```

### sumByPrefix

Sum counter values by ID prefix. Useful for aggregating all counters under a common prefix (e.g., all pages of a site).

```
GET /visit?action=sumByPrefix&prefix={PREFIX}
```

**Parameters:**

- `prefix` (required): ID prefix to match (alphanumeric, hyphens, underscores only)

**Response:**

```json
{
  "success": true,
  "total": 1234
}
```

**Usage Example:**

```javascript
// Sum all counters for osaka-kenpo (e.g., osaka-kenpo-art1, osaka-kenpo-art2, ...)
const response = await fetch(
  "https://api.nostalgic.llll-ll.com/visit?action=sumByPrefix&prefix=osaka-kenpo"
);
const { total } = await response.json();
console.log("Total views:", total);
```

### batchSumByPrefix

> **⚠️ POST Method Required** - This action requires POST because it takes an array payload.

Get counter totals summed for multiple ID prefixes in a single request. Each value is the same as `sumByPrefix` for that prefix.

```
POST /visit?action=batchSumByPrefix
Content-Type: application/json

{
  "prefixes": ["site-a", "site-b"]
}
```

**Request Body:**

- `prefixes` (required): Array of ID prefixes (1 to 1000; alphanumeric, hyphens, underscores only; up to 128 characters each)

**Response:**

```json
{
  "success": true,
  "data": { "site-a": 1234, "site-b": 0 }
}
```

**Notes:**

- Prefixes that match nothing return `0`
- Prefixes must not overlap: a list where one prefix starts with another (`site` and `site-a`) returns `400` `{"error":"prefixes must not overlap"}`. Exact duplicates are allowed
- Callable from any origin, like `batchGet`

### batchGet

> **⚠️ POST Method Required** - This action requires POST because it takes an array payload.

Get counter values for multiple IDs in a single request.

```
POST /visit?action=batchGet
Content-Type: application/json

{
  "ids": ["id1", "id2", "id3"]
}
```

**Request Body:**

- `ids` (required): Array of public counter IDs (max 1000)

**Response:**

```json
{
  "success": true,
  "data": {
    "id1": { "id": "id1", "total": 100, "today": 3, "yesterday": 2, "week": 18, "month": 42 },
    "id2": { "id": "id2", "total": 42, "today": 0, "yesterday": 1, "week": 8, "month": 21 },
    "id3": { "id": "id3", "total": 0, "today": 0, "yesterday": 0, "week": 0, "month": 0 }
  }
}
```

**Notes:**

- IDs that don't exist return all counter fields with `0`
- Maximum 1000 IDs per request

### batchCreate

> **⚠️ POST Method Required** - This action requires POST because it takes an array payload.

Create multiple counters in a single request. Existing IDs/URLs are skipped.

```
POST /visit?action=batchCreate
Content-Type: application/json

{
  "token": "your-secret",
  "items": [
    { "id": "page-1", "url": "https://example.com/page1" },
    { "id": "page-2", "url": "https://example.com/page2" }
  ]
}
```

**Request Body:**

- `token` (required): Owner token (8-16 characters)
- `items` (required): Array of `{id, url}` objects (max 100). `id`: alphanumeric, hyphens, underscores, up to 128 characters. `url`: must start with `https://`
- Browsers on sites other than `llll-ll.com` and localhost cannot read the response (this does not prevent the write itself)

**Response:**

```json
{
  "success": true,
  "created": 2,
  "skipped": 0
}
```

## Web Component Integration

```html
<script src="https://nostalgic.llll-ll.com/components/visit.js"></script>

<!-- Image format (default) -->
<nostalgic-counter id="yoursite-a7b9c3d4" type="total" theme="light" digits="6">
</nostalgic-counter>

<!-- Text format -->
<nostalgic-counter id="yoursite-a7b9c3d4" type="total" format="text"> </nostalgic-counter>

<!-- Text format with zero-padding -->
<nostalgic-counter id="yoursite-a7b9c3d4" type="total" format="text" digits="6">
</nostalgic-counter>
```

**Attributes:**

- `id`: Counter public ID
- `type`: Display type (total, today, yesterday, week, month)
- `theme`: Visual style - only for image format
  - Color themes: light, dark, retro, kawaii, mom, final
  - Image themes: mahjong, segment, nixie, dots_f
- `format`: Output format (image, text) - default: image
- `digits`: Zero-padding digits (only when specified)
- `lang`: UI language (ja, en) - default: auto-detect from browser (non-Japanese browsers use English)
- `api-base`: Custom API base URL (optional)

## TypeScript Support

For TypeScript projects using Web Components, create a `types.d.ts` file in your project root:

```typescript
// types.d.ts
import "react";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "nostalgic-counter": React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        id?: string;
        type?: "total" | "today" | "yesterday" | "week" | "month";
        theme?:
          | "light"
          | "dark"
          | "retro"
          | "kawaii"
          | "mom"
          | "final"
          | "mahjong"
          | "segment"
          | "nixie"
          | "dots_f";
        digits?: string;
        format?: "image" | "text";
        lang?: "ja" | "en";
      };
    }
  }
}
```

This prevents TypeScript build errors when using Web Components in React/Next.js projects.

## Usage Examples

### Basic Counter Setup

```javascript
// 1. Create counter
const response = await fetch(
  "https://api.nostalgic.llll-ll.com/visit?action=create&url=https://myblog.com&token=my-secret"
);
const data = await response.json();
console.log("Counter ID:", data.id);

// 2. Embed in HTML
document.body.innerHTML += `
  <script src="/components/display.js"></script>
  <nostalgic-counter id="${data.id}" type="total" theme="light"></nostalgic-counter>
`;
```

### Multiple Period Display

```html
<!-- Difinalerent time periods, same counter -->
<nostalgic-counter id="blog-a7b9c3d4" type="total" theme="light"></nostalgic-counter>
<nostalgic-counter id="blog-a7b9c3d4" type="today" theme="dark"></nostalgic-counter>
<nostalgic-counter id="blog-a7b9c3d4" type="week" theme="kawaii"></nostalgic-counter>
```

### Text Format Integration

```html
<!-- Inline text counters for modern layouts -->
<div class="stats">
  <span
    >Total visitors:
    <nostalgic-counter id="blog-a7b9c3d4" type="total" format="text"></nostalgic-counter
  ></span>
  <span
    >Today: <nostalgic-counter id="blog-a7b9c3d4" type="today" format="text"></nostalgic-counter
  ></span>
</div>

<!-- Zero-padded display -->
<div class="retro-style">
  Visitor Count:
  <nostalgic-counter id="blog-a7b9c3d4" type="total" format="text" digits="8"></nostalgic-counter>
</div>
```

### Manual Count Control

```javascript
// Count manually (no automatic counting)
const count = await fetch(
  "https://api.nostalgic.llll-ll.com/visit?action=increment&id=blog-a7b9c3d4"
);
const data = await count.json();

// Get as image
document.querySelector("#counter").src =
  `https://api.nostalgic.llll-ll.com/visit?action=get&id=blog-a7b9c3d4&type=total&theme=light`;
```

## Security Notes

- Owner tokens are stored as SHA256 hashes
- Public IDs are safe to expose (get/increment only)
- Daily duplicate prevention per IP+UserAgent (resets at midnight)
- Tokens should not be reused across sites
