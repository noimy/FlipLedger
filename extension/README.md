# FlipLedger Chrome extension

A panel next to the page. Open an eBay search, a seller's items or a product, and find the same thing on Amazon (or the
other way round), with the profit after eBay fees. What you save shows up on the Research page in FlipLedger.

## Install

1. Download this `extension` folder to your computer and keep it there: Chrome loads it from that place every time.
2. In Chrome (116 or newer), open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension` folder.
5. Click the puzzle piece next to the address bar and pin **FlipLedger**.

## The product finder

Click the FlipLedger button, then **Product finder**. (Or press **Open the finder** on the Research page in FlipLedger.)

1. Write what to look for on eBay, one search on each line. `@name` looks through one seller.
2. Set what counts as worth selling: minimum profit and margin, how many sold, the price range, and the sales tax you pay.
3. Press **Start** once. For each search it keeps the 10 best sellers that are new, in your price range and not a risky brand.
   Then it goes through the products one by one: reads the eBay listing, searches Amazon for its whole name,
   compares photos, names, sizes and barcodes, opens the closest results that are cheap enough (three at most), and works out the profit.
4. **Worth selling** goes to FlipLedger by itself while FlipLedger is open, or when you press **Send to FlipLedger**.
   There it is saved on the Research page, once, and a product that has a cost already is never changed.
5. When it isn't sure, it shows the closest products on Amazon next to the eBay one, always with the first two Amazon showed.
   Click the right one (or press its number), or **N** for none of these. The other products go on meanwhile. **No match** keeps
   the closest ones too, so you can still look at them.

One start looks up 40 products at most, a few seconds apart. Keep the page open while it runs. A robot check stops it: answer
it yourself, then press Start again. Nothing is lost.

Products also get into the finder from an eBay page (**Add to the finder** in the panel) and from FlipLedger
(**Send … without a match**, or **Send … to the product finder** under a search). FlipLedger can fill the list and read it, but it can't start a search.

Photos are compared by a small free model that runs in your browser (about 23 MB, downloaded once; no key, no cost, and your
photos aren't uploaded). It can't be loaded inside an extension, so it runs in `photos.html` on FlipLedger's address, in a hidden frame.

## Use the panel

1. Open eBay and click the FlipLedger button. The panel lists what is on the page: price, shipping, how many sold, and
   the most you could pay and still make your minimum.
   **Sold prices** opens what the same product really sold for. There the panel says how many sold in the last 30 days,
   for how much, and the most you could pay. Results that eBay added although they match fewer words are not counted.
2. **Their items** and **What they sold** open a seller's page. **Remember** keeps the seller in *My list*.
3. Open an eBay product and the panel looks for it on Amazon by itself, in a tab behind the page that closes again. It
   shows the best match, why it fits (barcode, brand, model number, size, pack, color, picture) and the profit. You can
   switch this off under the product.
4. On a page of results, **Find the first 10 on Amazon** does the same for each, one after the other. Press it
   again for the next 10, or tick items to choose which.
5. **Check it** opens the match next to the eBay item. **Save this match** keeps it in *My list* and fills in the Research
   page; nothing is saved there until you press Save. A product you had saved without a cost gets the match added to it.
6. Nothing found? **Open Amazon** shows the whole search, with the best match first and **Compare** on each.

A match is a guess. Look at both products yourself, above all size, color and how many are in the pack.

Amazon items can be saved and researched. They can only be listed once you have them in hand: eBay does not allow buying
from Amazon after the sale and sending it to your buyer.

## What it does and doesn't do

- It reads the eBay or Amazon page in front, while the panel is open. On other sites it sees only the title and link of
  the tab you click it on.
- The finder opens pages only after you press Start. The panel by itself opens one Amazon search for an eBay product you open. For a list it does so when you press the button: at
  most 10 at a time, a few seconds apart. If Amazon asks for a robot check, it stops and leaves that to you.
- Amazon's conditions do not allow automated reading of its pages, so use this on a small scale and at your own choice.
- The list is kept in this browser. Nothing is sent anywhere except to FlipLedger, when you press Save.
- eBay and Amazon can change their pages. If a price or title is missing or wrong, `page.js` is the file to fix.

## Changing it

- After changing files here, click the round arrow on the extension's card in `chrome://extensions`.
- `profit-core.js` and `research-core.js` are copies from `public/`: change them there, then copy them here.
- `npm test` checks the matching. `npm run test:extension` runs the whole extension in a separate Chrome on made-up pages.
