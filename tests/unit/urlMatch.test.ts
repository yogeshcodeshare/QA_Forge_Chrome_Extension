import { describe, expect, it } from 'vitest';
import { isChangingPart, pagePattern, samePage } from '../../src/core/urlMatch';

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('the page a step landed on, when parts of its address change on every visit', () => {
  it('matches a sign-in page whose "/referer/<encoded page>" differs on replay', () => {
    // Arrange
    const recorded = '/saudi-en/customer/account/login/referer/aHR0cHM6Ly9lbGVnb3FhLm1lLXJldGFpbC5jb20vc2F1ZGktZW4v/';
    const now = '/saudi-en/customer/account/login/referer/aHR0cHM6Ly9lbGVnb3FhLm1lLXJldGFpbC5jb20vc2F1ZGktZW4vd2lzaGxpc3Qv/';
    // Act
    const same = samePage(recorded, now);
    // Assert
    expect(same).toBe(true);
  });

  it('still catches a really different page, and ignores only a trailing slash', () => {
    // Arrange / Act / Assert
    expect(samePage('/saudi-en/adults-gifts', '/saudi-en/adults-gifts-sale')).toBe(false);
    expect(samePage('/saudi-en/customer/account/login/referer/aHR0cHM6Ly9l', '/saudi-en/customer/account/create/referer/aHR0cHM6Ly9l')).toBe(false);
    expect(samePage('/saudi-en/wishlist/', '/saudi-en/wishlist')).toBe(true);
  });

  it('treats tokens, UUIDs and long hex ids as changing, but not readable names', () => {
    // Arrange
    const changing = ['aHR0cHM6Ly9lbGVnb3Fh', '3f2b8c1e-4d5a-4b6c-9e7f-0a1b2c3d4e5f', 'a3f9c2e81b7d4f60'];
    const fixed = ['lego-city-police-station-60316', 'architecture', 'turtle-protection-vehicle', '1234567'];
    // Act
    const a = changing.map(isChangingPart);
    const b = fixed.map(isChangingPart);
    // Assert
    expect(a).toEqual([true, true, true]);
    expect(b).toEqual([false, false, false, false]);
  });

  it('writes a Playwright URL pattern where the changing part matches any value', () => {
    // Arrange
    const path = '/saudi-en/customer/account/login/referer/aHR0cHM6Ly9lbGVnb3Fh/';
    // Act
    const re = new RegExp(pagePattern(path, esc));
    // Assert
    expect(re.test('https://shop.test/saudi-en/customer/account/login/referer/ZZZotherTOKEN123abc/')).toBe(true);
    expect(re.test('https://shop.test/saudi-en/customer/account/create/')).toBe(false);
    expect(new RegExp(pagePattern('/saudi-en/adults-gifts', esc)).test('https://shop.test/saudi-en/adults-gifts-sale')).toBe(false);
  });
});
