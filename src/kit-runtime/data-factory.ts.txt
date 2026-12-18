/**
 * GAP-6: test data made on the fly, without a package. Values are unique per test and run, yet
 * reproducible from a seed (pass the test title to get the same values on a retry).
 * Only for TEST environments: production tests never create real accounts or orders.
 */
let counter = 0;

/** A small seeded random number generator (mulberry32). */
export function seeded(seed: string | number): () => number {
  let h = typeof seed === 'number' ? seed : [...seed].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 2654435761), 1779033703);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Factory {
  /** unique text: `${prefix}-<time><n>` */
  unique(prefix?: string): string;
  /** unique e-mail at a domain that never receives mail (example.com is reserved) */
  email(prefix?: string): string;
  person(): { firstName: string; lastName: string; fullName: string };
  phone(countryCode?: string): string;
  address(): { street: string; city: string; postcode: string };
  pick<T>(items: readonly T[]): T;
  int(min: number, max: number): number;
}

const FIRST = ['Aisha', 'Omar', 'Priya', 'Rahul', 'Sara', 'Yusuf', 'Maria', 'Chen', 'Lina', 'Arjun'];
const LAST = ['Khan', 'Sharma', 'Haddad', 'Patel', 'Garcia', 'Nasser', 'Iyer', 'Lopez', 'Wang', 'Rao'];
const CITY = ['Riyadh', 'Jeddah', 'Mumbai', 'Pune', 'Dubai', 'London'];

export function factory(seed: string | number = Date.now()): Factory {
  const rnd = seeded(seed);
  const int = (min: number, max: number): number => min + Math.floor(rnd() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)];
  const unique = (prefix = 'qa'): string => `${prefix}-${Date.now().toString(36)}${(counter++).toString(36)}`;
  return {
    unique,
    email: (prefix = 'qa') => `${unique(prefix)}@example.com`,
    person: () => {
      const firstName = pick(FIRST);
      const lastName = pick(LAST);
      return { firstName, lastName, fullName: `${firstName} ${lastName}` };
    },
    phone: (cc = '+966') => `${cc}5${String(int(10_000_000, 99_999_999))}`,
    address: () => ({ street: `${int(1, 999)} Test Street`, city: pick(CITY), postcode: String(int(10_000, 99_999)) }),
    pick,
    int,
  };
}
