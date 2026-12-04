"""Build the shareable static pages from approved collection cards and catalog prices."""
import json
import re
from html import escape, unescape
from pathlib import Path
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://laceleatherarcane.com/"
LISTINGS = {
    "leather-mushroom-keychain": 4630144580, "lighter-armor": 4631988588,
    "leather-coin-purse": 4630432571, "howlette": 4630658274, "foxglove": 4631395696,
    "leather-book-harness": 4630445378, "oakenson": 4630438371,
}
collection = (ROOT / "handcrafted.html").read_text()
catalog = (ROOT / "catalog.js").read_text()


def match(pattern, source):
    return re.search(pattern, source, re.S).group(1)


def tag_text(html):
    return unescape(re.sub("<[^>]+>", "", html))


def product_page(card, cards):
    title = tag_text(match(r"<h2[^>]*>(.*?)</h2>", card))
    slug = match(r'<h2[^>]*><a href="./([^"]+)\.html"', card)
    url = SITE + slug + ".html"
    mushroom = slug == "leather-mushroom-keychain"
    img = match(r"(<img [^>]+>)", card).replace('loading="lazy"', 'fetchpriority="high"')
    src = match(r'src="([^"]+)"', img)
    alt = match(r'alt="([^"]+)"', img)
    desc = re.findall(r'<p>(.*?)</p>', match(r'<div class="editorial-card-copy">(.*?)</div>', card), re.S)
    description = " ".join(map(tag_text, desc))
    price = match(r'\$(\d+\.\d+) USD', card)
    product_id = "mushroom-magpie" if mushroom else slug
    assert float(price) == float(match(r'"'+product_id+r'": \{[^\n]*?price: ([\d.]+)', catalog))
    public_title = title + " | Lace &amp; Leather Arcane"
    gallery = []
    pictures = [urljoin(SITE, src)]
    if "data-"+slug+"-photo" in card:
        control = match(r'aria-pressed="true">([^<]+)', card)
        interior = match(r'<noscript>.*?href="([^"]+)"', card)
        alt2 = match(r'src: "' + re.escape(interior) + r'",\s*alt: "([^"]+)"', collection)
        pictures.append(urljoin(SITE, interior))
        for label, path, caption in [(control, src, alt), ("Interior", interior, escape(alt2))]:
            gallery.append(f'<button class="archive-add" type="button" data-src="{path}" data-alt="{caption}" aria-pressed="{str(path == src).lower()}">{label}</button>')
    selector = match(r'(<label.*?</select>)', card) if mushroom else ""
    purchase = match(r'(<div class="archive-buy">.*)</article>', card).strip()
    detail_id = ' id="mushroom-detail"' if mushroom else ""
    etsy = f"https://laceleatherarcane.etsy.com/listing/{LISTINGS[slug]}"
    if mushroom:
        etsy += "/handmade-leather-mushroom-keychain"
        pictures.extend(urljoin(SITE, f"assets/handcrafted-preview/{pid}.webp") for pid in re.findall(r'<option value="(mushroom-[^"]+)"', selector))
    offer = {"@type": "Offer", "price": price, "priceCurrency": "USD", "url": url,
             "availability": "https://schema.org/MadeToOrder"}
    schema = {"@context": "https://schema.org", "@type": "Product", "name": title,
              "description": description, "url": url, "image": pictures,
              "brand": {"@type": "Brand", "name": "Lace & Leather Arcane"}, "offers": offer}
    if mushroom:
        schema.update({"@type":"ProductGroup", "productGroupID":slug, "variesBy":"https://schema.org/color"})
        schema["hasVariant"] = []
        for pid, name in re.findall(r'<option value="(mushroom-[^"]+)"[^>]*>([^<]+)', selector):
            variant_url = url + "#" + pid.removeprefix("mushroom-")
            schema["hasVariant"].append({"@type":"Product", "sku":pid, "color":name, "name":title+" — "+name,
                "image":urljoin(SITE,f"assets/handcrafted-preview/{pid}.webp"), "offers":dict(offer,url=variant_url)})
    else:
        schema["sku"] = slug
    related = []
    for other in cards:
        if other != card:
            related.append(match(r'<h2[^>]*>(.*?)</h2>', other))
    head_assets = match(r'(<script src="./measurement.js.*?<link rel="stylesheet" href="./artisan-home.css[^>]*>)', collection)
    nav = match(r'(<nav class="artisan-nav".*?</nav>)', collection)
    footer = match(r'(<footer.*?</footer>)', collection)
    scripts = re.findall(r'<script src="./(?:catalog|product-purchase|mushroom-colorways)\.js[^"]*"></script>', collection)
    if not mushroom:
        scripts = [s for s in scripts if "mushroom-colorways" not in s]
    return slug, f'''<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{public_title}</title>
<meta name="description" content="{escape(description)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="product"><meta property="og:title" content="{public_title}">
<meta property="og:url" content="{url}"><meta property="og:description" content="{escape(description)}">
<meta property="og:image" content="{pictures[0]}"><meta property="og:image:alt" content="{alt}">
<meta property="product:price:amount" content="{price}"><meta property="product:price:currency" content="USD">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{json.dumps(schema, ensure_ascii=False)}</script>
{head_assets}
<link rel="stylesheet" href="./handmade-product.css">
</head><body><div class="bg" aria-hidden="true"></div>
<main class="wrap artisan-home compact-page">
{nav}
<article class="editorial-card product-detail"{detail_id}>
<figure>{img}<figcaption>{' '.join(gallery)} <a data-full-photo href="{src}" target="_blank" rel="noopener">Open full-size photograph</a></figcaption></figure>
<div><h1>{title}</h1>{''.join('<p>'+p+'</p>' for p in desc)}
{selector}
{purchase}
<p>Ships within the U.S. Choose USPS Ground Advantage or Priority Mail at checkout. Shipping is calculated for your parcel and ZIP code.</p>
<a href="{etsy}">View on Etsy</a></div></article>
<nav class="product-related" aria-label="Related handmade goods"><a href="./handcrafted.html">All handcrafted goods</a> {' '.join(related)}</nav>
{footer}</main>
{chr(10).join(scripts)}
<script src="./handmade-gallery.js"></script></body></html>
'''


cards = re.findall(r'<article class="editorial-card archive-product".*?</article>', collection, re.S)
assert len(cards) == len(LISTINGS)
for card in cards:
    slug, html = product_page(card, cards)
    (ROOT / (slug + ".html")).write_text(html)
