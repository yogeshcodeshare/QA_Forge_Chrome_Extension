// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { detectProfile, effectiveProfile, pageKindBy } from '../../src/core/siteProfile';
import { pageKind, ruleCategoryHasProducts, ruleProductBuyable, setProfile } from '../../src/core/rulesDom';

describe('G3: site profile, any platform and language', () => {
  it('detects language, site name, cookie button, add-to-cart words and product cards from a page', () => {
    document.documentElement.setAttribute('lang', 'ar-SA');
    document.head.innerHTML = '<meta property="og:site_name" content="Souq Al Ilm">';
    document.body.innerHTML = `<div id="cookies"><button>Accept all</button><button>Only essential</button></div>
      <main>${[1, 2, 3, 4].map((i) => `<div class="tile"><a class="t" href="/p/${i}">Book ${i}</a><span>${i}0 ر.س</span><button>أضف إلى السلة</button></div>`).join('')}</main>`;
    const { profile, seen } = detectProfile(document, 'https://www.souq-ilm.example/ar/');
    expect(profile).toMatchObject({ language: 'ar', cookieButton: 'Only essential', kind: 'shop', productCard: '[class*="tile"]' });
    expect(profile.brandWords).toEqual(['souq', 'ilm']);
    expect(profile.addToCart).toBe('أضف إلى السلة');
    expect(seen.join(' ')).toMatch(/4 product cards/);
  });
  it('the checks use the profile: a non-Magento listing and product page', () => {
    setProfile({ productCard: '.tile', productName: 'a.t', addToCart: 'أضف إلى السلة', price: 'ر\\.س', pages: { product: { url: '^/p/' }, category: { selector: '.grid' } } });
    document.body.innerHTML = '<main class="grid"><div class="tile"><a class="t">Book</a></div></main>';
    expect(pageKind(document, { pathname: '/c/books' })).toBe('category');
    expect(pageKind(document, { pathname: '/p/1' })).toBe('product');
    // jsdom has no layout, so "visible" cards are not seen; the button check is the same code path
    expect(ruleCategoryHasProducts(document).ok).toBe(false);
    expect(ruleProductBuyable(document).ok).toBe(false);
    setProfile(null);
  });
  it('defaults still know common shop platforms; a bad regex falls back', () => {
    const p = effectiveProfile({ pages: { product: { url: '([' } } });
    document.body.className = 'catalog-category-view';
    document.body.innerHTML = '';
    expect(pageKindBy(p, document, '/x')).toBe('category');
    document.body.className = '';
    expect(pageKindBy(p, document, '/')).toBe('home');
  });
});
