# Meta BM AutoVerify

A Chrome extension (Manifest V3) that helps you complete Meta Business verification with your own business details. It reads your certificates, fills Meta's form, pauses for codes and CAPTCHA, and submits only after you approve.

It is not made by, connected to or approved by Meta. It cannot get a business verified: Meta decides that.

> **Tested on:** a local stand-in for Meta's pages, in Chromium 154. It has **not** been run on a live Meta account. Meta changes its pages often and shows different versions to different people, so watch the first run closely. See [If Meta's page is not recognised](#if-metas-page-is-not-recognised).

## Install

1. Download [`meta-bm-autoverify-1.3.0.zip`](meta-bm-autoverify-1.3.0.zip) and unzip it, or use the `extension` folder from this repository. Keep the folder somewhere permanent.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`.
4. Pin **Meta BM AutoVerify** to the toolbar and open it.

Needs Chrome 120 or later. There is nothing to build. After changing any file, press the reload icon on `chrome://extensions`.

## Use

1. **Document Manager:** import a Udyam, GST, incorporation or other certificate (PDF, JPG or PNG). Details are read on your computer, with OCR for scans. Check each value against the document, then choose **Create profile from this**. A profile with no business type gets Sole proprietorship.
2. **Business Profiles:** complete the rest. If you have several registration numbers, choose the one printed on the document you will upload.
3. Log in to Meta in the same browser. You need full control of the business portfolio.
4. **Dashboard, Business portfolio:** while Business settings is open in the Meta tab, choose **Read portfolios from the Meta tab**, then **Use this portfolio**. The list comes from the page only. No cookies, tokens or network calls are used. If the Meta tab shows a different portfolio, the workflow stops and asks you to switch.
5. **Dashboard:** choose **Start Automation**. The workflow finds the open business portfolio by itself (name and ID, shown on the Dashboard and in Verification Status). If it is not the one you want, it asks before going on.
6. **Business portfolio info:** the workflow opens it, fills the business name and registration number from your profile, and shows a review. Nothing is saved until you approve that review.
7. **Security Center:** the workflow opens it, presses **Start verification** and fills the same business details. Business type is always filled as Sole proprietorship. You review each page, then the final page.
8. **OTP and CAPTCHA:** when Meta shows a code or a CAPTCHA, the workflow pauses. You type them into Meta yourself and then press **I have completed it** on the Dashboard. The extension never reads or types them.
9. Read the final review, tick the confirmation and approve. Only then is the submit button pressed, once.
10. **Verification Status** shows what Meta displays, in Meta's words.

**Business Managers** lists the businesses on the Meta page you have open. Press **Scan BMs** while Business settings is open. Each card shows the status words Meta displays (Active, Restricted, Verified, Unverified, Disabled). You can search, filter, copy the IDs, export a CSV, pick one to work on, or open its Settings, Business info or Account Quality page in a new tab. The scan reads the page only: no cookies, tokens or network calls. It can't change anything in Meta.

**BM Autofill** fills only the form that is open, without the workflow. It shows a preview first and never submits.

## What it will not do

| Rule | How it is kept |
|---|---|
| Never submit without approval | Submit, Finish, Done, Confirm and similar buttons need the final review. An approval covers one exact page and is void if anything on it changes. |
| Never handle codes or CAPTCHA | These pages pause the workflow. No field on them is read, and codes and passwords are never stored or typed. |
| Never get around Meta's checks | It stops at "ineligible" and does not press disabled buttons. |
| Never invent business details | Missing details are reported. A value already on the page is not replaced unless you choose to. |
| Never tick a declaration for you | You read it and tick it yourself. |
| Never use test addresses as real ones | Generated addresses carry a `TST-####` code and are remembered, so profiles refuse them even with the code removed. |
| Never alter a certificate | Originals are stored byte for byte with a SHA-256 fingerprint, checked before every use. Drafts are separate files, marked as drafts on every page, and cannot be attached to the form. |
| Never claim success | A status is recorded only with the words Meta displayed. |

## Privacy

- Profiles, documents and extracted text stay in this browser, encrypted with AES-256-GCM.
- Without a passphrase, the key is kept in the same browser profile. That does not protect you from someone who can use your computer account. Set a passphrase in **Settings** for that. It cannot be recovered.
- The activity log, status history and settings are not encrypted. The log can contain your business name, portfolio name and names of attached files, but not registration numbers or document text.
- Nothing is sent anywhere except what is filled or attached on Meta's own page. No analytics, no remote code. OCR and PDF libraries are bundled.
- Permissions: `storage`, `scripting`, and access to `https://business.facebook.com/` only.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Security Center was not found" | Open Settings, then Security Center in the Meta tab, and continue. |
| "Meta has disabled Start verification" | Meta enables it only when a product you use needs it. There is no way around this. |
| "... fields need your attention" | They are outlined on the Meta page. Fill them there, or choose what to do in the Dashboard. |
| "Meta moved to a page outside Business settings" | Usually a login or security check. Finish it, go back to business.facebook.com, and continue. |
| "No confirmation from Meta yet" | Look at the Meta tab. The button is not pressed again without a new approval. |
| A value was read wrongly from a scan | Correct it on the document's page. For Hindi certificates, change the document language in Settings. |
| The PDF asks for a password | Enter it when asked. It is used once and not saved. GST and e-PAN files often have one. |

Pause, Resume and Stop work at any point. Closing the Meta tab stops the run. The current run is kept in memory and is lost when the browser closes; profiles and documents are not.

### If Meta's page is not recognised

Fields are found by what a person reads: accessible labels, label text, group headings, placeholders, nearby text, then field names. Nothing depends on Meta's CSS classes.

- **A field has no match or a wrong one:** open **BM Autofill**, read the form, and pick the right match. It is remembered.
- **Meta moved a page:** change its address in **Settings**.
- **The page is not in English:** button and status wording is recognised in English only. Set Facebook to English, or press the buttons yourself and continue.

Wording rules are in `extension/lib/field-matcher.js` (fields) and `extension/verification-workflow.js` (buttons and status).

## Files

```
meta-bm-autoverify/
  extension/                  load this folder in Chrome
    manifest.json
    popup.html  popup.js  popup.css     dashboard
    options.html  options.js            options page
    background.js                       service worker, the only part that talks to the Meta tab
    content.js                          reads and fills the Meta page
    verification-workflow.js            the 16 steps, approval and pauses
    business-manager.js                 profiles, validation, comparison with documents
    document-manager.js                 originals, checklist, drafts
    pdf-processor.js                    PDF text and OCR
    address-generator.js                test addresses and PIN checks
    india-addresses.json                bundled address data
    lib/                                field reading and matching, ID checks, encryption, draft PDF writer
    ui/                                 one file per dashboard section
    vendor/                             pdf.js and Tesseract with licences, versions and hashes
  tools/                                rebuild the address data and vendor folder, make a zip
  test/                                 unit tests, end-to-end test, specimen documents
```

## Test

Unit tests need only Node 20.12 or later (22.2 for `npm run package`):

```sh
cd meta-bm-autoverify
npm test
```

The end-to-end test loads the extension in a real browser and maps business.facebook.com to a local page, so nothing reaches Meta. It needs `openssl` and a Chromium or Chrome:

```sh
npm install
CHROME_PATH="/path/to/chrome" npm run test:e2e
```

It covers PDF import, OCR, a protected PDF, drafts, autofill in React forms, the whole workflow including one approved submit, the OTP and CAPTCHA pauses, the passphrase lock, both themes, and that no request leaves the computer. Screenshots go to `test/e2e/output/`.

To try it by hand without a Meta account, import the files in `test/fixtures/`. They describe an invented business and are marked SPECIMEN. Do not use them in a real submission.

`npm run package` makes a zip in `dist/`.

## Address data

36 states and union territories, 754 districts, 15,272 cities and 19,486 PIN codes.

- **States, districts and PIN codes:** Department of Posts, All India Pincode Directory, [data.gov.in](https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month), under the [Government Open Data License - India](https://www.data.gov.in/Godl), through `@devzoy/indian-pincode-geo` (directory version 2025.10.03).
- **City names:** [countries-states-cities-database](https://github.com/dr5hn/countries-states-cities-database), Open Database License 1.0, through `@vishivish18/india-states-cities`. `india-addresses.json` is available under the same licence.

The postal directory has no city column, so the city for each PIN is worked out from the nearest post town. Treat a city warning as a reason to look, not as proof of a mistake. Districts created recently may be missing.

## Bundled libraries

pdf.js 6.5.438 (Apache-2.0), Tesseract.js and its core 7.0.0 (Apache-2.0), English and Hindi language data 1.0.0. Licence texts are beside the files in `extension/vendor/`, and `vendor.json` lists a SHA-256 for each.
