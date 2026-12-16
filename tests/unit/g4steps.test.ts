// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { checkPlan, generateSpec } from '../../src/ai/plan';
import { specToCases } from '../../src/core/specPlan';
import { actCheck, actSelect, ruleFieldError, ruleTextIn, ruleTitleContains } from '../../src/core/rulesDom';

const spec = (plan: ReturnType<typeof checkPlan>['plan']) => generateSpec({ id: 'TC-FORM-001', title: 't', page: 'form', feature: 'f', priority: 'p1', suites: ['sanity'], section: 's', scenarioNo: '1.1', plan });

describe('G4: general steps for any site', () => {
  it('checkPlan keeps form / app steps, refuses empty checks', () => {
    const { plan, problems } = checkPlan([
      { do: 'open', path: '/apply', say: 'open' },
      { do: 'select', field: 'Country', option: 'India', say: 's' },
      { do: 'check', field: 'I agree', on: true, say: 'c' },
      { do: 'urlContains', text: '', say: 'empty' },
      { do: 'textIn', region: 'Summary', text: 'India', say: 't' },
      { do: 'tableHas', cells: ['INV-1', 'Paid'], say: 'tb' },
      { do: 'fieldError', field: 'Email', text: 'required', say: 'fe' },
    ]);
    expect(plan.map((p) => p.do)).toEqual(['open', 'select', 'check', 'textIn', 'tableHas', 'fieldError']);
    expect(problems.join(' ')).toMatch(/text/);
  });
  it('generated code round-trips back into plan steps (In this Chrome)', () => {
    const { plan } = checkPlan([
      { do: 'open', path: '/', say: 'o' },
      { do: 'select', field: 'Country', option: 'India', say: 's' },
      { do: 'countAtLeast', text: 'Result', n: 3, say: 'n' },
      { do: 'titleContains', text: 'Apply', say: 'tt' },
    ]);
    const src = spec(plan);
    expect(src).toContain('await R.select(page, "Country", "India");');
    const [c] = specToCases(src);
    expect(c.unsupported).toBeUndefined();
    expect(c.plan.map((p) => p.do)).toEqual(['open', 'select', 'countAtLeast', 'titleContains']);
  });
  it('a new-tab step switches page and is marked runner-only', () => {
    const { plan } = checkPlan([{ do: 'open', path: '/', say: 'o' }, { do: 'clickNewTab', text: 'Help', say: 'h' }, { do: 'titleContains', text: 'Help', say: 't' }]);
    const src = spec(plan);
    expect(src).toContain('async ({ page: start }) => {');
    expect(src).toContain('page = await R.clickNewTab(page, "Help");');
    expect(specToCases(src)[0].unsupported).toMatch(/new tab/);
  });
  it('in-page checks and actions', () => {
    document.title = 'Apply now';
    document.body.innerHTML = `<form><label for="c">Country</label><select id="c"><option>UK</option><option>India</option></select>
      <label><input type="checkbox" name="agree"> I agree</label><input type="checkbox" aria-label="I agree">
      <label for="e">Email</label><input id="e" required aria-invalid="true"></form>
      <section><h2>Summary</h2><p>Country: India</p></section><table><tr><td>INV-1</td><td>Paid</td></tr></table>`;
    expect(ruleTitleContains(document, 'apply').ok).toBe(true);
    expect(actSelect(document, 'Country', 'India').ok).toBe(true);
    expect((document.getElementById('c') as HTMLSelectElement).value).toBe('India');
    expect(actCheck(document, 'I agree', true).ok).toBe(true);
    expect(ruleFieldError(document, 'Email').ok).toBe(true);
    expect(ruleTextIn(document, 'Summary', 'India').ok).toBe(true);
    expect(ruleTextIn(document, 'Summary', 'France').ok).toBe(false);
  });
});
