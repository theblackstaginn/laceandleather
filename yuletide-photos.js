/* Lace & Leather Arcane: reversible Yuletide photography. */
(function applyYuletidePhotos(doc, now) {
  // Paused pending review of seasonal photography.
  const campaignEnabled = false;
  if (!campaignEnabled) return;
  // One seasonal campaign: December 4–25, 2026, US Eastern time.
  if (now < Date.parse("2026-12-04T05:00:00Z") || now >= Date.parse("2026-12-26T05:00:00Z")) return;
  const base = "./assets/handcrafted-preview/";
  const photos = {
    "howlette.webp": ["Howlette-Yuletide.png", "The Howlette, a hand-stitched leather envelope pouch with an ornate seal and a bone charm bound in crimson thread."],
    "coin-purses-workbench.webp": ["Coin-Purse-Yuletide.png", "Handmade leather coin purses with antique brass-tone kiss-lock frames."],
    "foxglove.webp": ["Foxglove-Yuletide.png", "Foxglove leather fox coin purse with russet ears, cream cheeks and a brass-tone kiss lock."],
    "book-harness-workbench.webp": ["Book-Harness-Yuletide.png", "Handmade leather book harness fitted around a hardcover book."],
    "oakenson-workbench.webp": ["Oakenson-Yuletide.png", "Oakenson, a handmade acorn-shaped leather shoulder bag with layered leather leaves and antique brass-tone hardware."],
    "mushroom-keychains-workbench.webp": ["Mushrooms-Yuletide.png", "Handmade leather mushroom keychains in six woodland colorways."],
    "39997106-952A-4F60-A535-654897F2AE4B.png": ["Lighter-Armor-Yuletide.png", "Hand-stitched brown leather lighter sleeve with ember-red stitching."]
  };
  const lookup = source => source && source.startsWith(base) ? photos[source.slice(base.length)] : undefined;
  for (const photo of doc.querySelectorAll("img[src]")) {
    const match = lookup(photo.getAttribute("src"));
    if (!match) continue;
    const seasonal = base + match[0];
    photo.src = seasonal;
    photo.alt = match[1] + " Yuletide edition.";
    const tile = photo.closest(".collection-tile");
    if (tile && tile.style.getPropertyValue("--collection-photo")) {
      tile.style.setProperty("--collection-photo", `url('${seasonal}')`);
    }
  }
  // Keep full-size links and exterior gallery controls in sync with the displayed photo.
  for (const link of doc.querySelectorAll("a[data-full-photo][href]")) {
    const match = lookup(link.getAttribute("href"));
    if (match) link.setAttribute("href", base + match[0]);
  }
  for (const button of doc.querySelectorAll("button[data-src]")) {
    const match = lookup(button.dataset.src);
    if (match) {
      button.dataset.src = base + match[0];
      button.dataset.alt = match[1] + " Yuletide edition.";
    }
  }
})(document, Date.now());
