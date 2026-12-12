# search test plan

## Application Overview

The search feature is initiated by clicking an icon on the home page, which reveals an input box. It provides autocomplete suggestions for products and keywords once at least three characters are typed, and also supports searching by SKU. Users can clear the input field with a dedicated icon, and clicking a product suggestion navigates to its specific product detail page.

Start: https://lego.saudiblocks.com/saudi-en/. Written by QA Forge from a recorded walkthrough; approved by the tester.

## Test Scenarios

### 1. search

**Seed:** `tests/seed.spec.ts`

#### 1.1 TC-HOME-007 Verify Search Icon and Input Box Appearance

**Scenario:** Clicking the search icon on the home page should reveal the search input box with the correct placeholder text.  
**Priority:** p0 · **Suites:** sanity, regression · **Covers:** R1, R2

**Steps:**
1. Open the home page
2. Click the search icon
3. Verify the search input box with placeholder 'Enter Keyword or Item' is visible

**Expected Results:**
- A search input box should appear, and its placeholder text should be 'Enter Keyword or Item'.

#### 1.2 TC-HOME-008 Verify Autocomplete Behavior for Less Than 3 Characters (Bug)

**Scenario:** Typing less than 3 characters into the search box should not display autocomplete suggestions. Pressing Enter should not perform a search or navigate to a search results page, as per expected behavior. Current behavior is a bug.  
**Priority:** p1 · **Suites:** regression · **Covers:** R3

**Steps:**
1. Open the home page
2. Click the search icon
3. Type 'bu' into the search input box
4. Press Enter
5. Verify the page lands on the search results page for 'bu' (Current Bug)
6. Verify the heading indicates search results for 'BU'

**Expected Results:**
- No autocomplete suggestions should appear below the search bar. Pressing Enter should not trigger a search or navigate to a search results page. (Current behavior: Navigates to a search results page for 'BU' with 1597 products, which is a bug as per Q1 answer).

#### 1.3 TC-HOME-009 Verify Autocomplete Suggestions for 3+ Characters (Keywords and Products)

**Scenario:** Typing 3 or more characters into the search box should display autocomplete suggestions, including both products and keywords.  
**Priority:** p0 · **Suites:** sanity, regression · **Covers:** R3, R4

**Steps:**
1. Open the home page
2. Click the search icon
3. Type 'bum' into the search input box
4. Verify product suggestion 'LEGO® Bumblebee Robot & Vehicle' is visible
5. Verify keyword suggestion 'Search For Bumblebee' is visible

**Expected Results:**
- An autocomplete pop-up should appear, displaying product suggestions (with names and prices) and keyword suggestions related to 'bum'.

#### 1.4 TC-HOME-010 Verify Autocomplete for a Complete Keyword

**Scenario:** Typing a complete and relevant keyword should display specific product suggestions related to that keyword.  
**Priority:** p1 · **Suites:** regression · **Covers:** R4

**Steps:**
1. Open the home page
2. Click the search icon
3. Type 'bumblebee' into the search input box
4. Verify product suggestion 'LEGO® Bumblebee Robot & Vehicle' is visible
5. Verify product suggestion 'LEGO® Bumblebee' is visible

**Expected Results:**
- The autocomplete pop-up should display product suggestions like 'LEGO® Bumblebee Robot & Vehicle', 'LEGO® Costume Party with Unicorn & Fairy', and 'LEGO® Bumblebee'.

#### 1.5 TC-HOME-011 Verify Clear Field Functionality

**Scenario:** The search input box should contain a 'Clear Field' (cross) icon, and clicking it should clear the input field.  
**Priority:** p0 · **Suites:** sanity, regression · **Covers:** R5

**Steps:**
1. Open the home page
2. Click the search icon
3. Type 'bumblebee' into the search input box
4. Click the 'Clear Field' (cross) icon
5. Verify the placeholder 'Enter Keyword or Item' is visible, indicating the field is empty

**Expected Results:**
- The search input field should be cleared after clicking the 'Clear Field' icon.

#### 1.6 TC-HOME-012 Verify Search by SKU (Item Number)

**Scenario:** The search feature should support searching by SKU, displaying relevant product suggestions.  
**Priority:** p0 · **Suites:** sanity, regression · **Covers:** R6

**Steps:**
1. Open the home page
2. Click the search icon
3. Type '40647' into the search input box
4. Verify 'LEGO® Lotus Flowers' product suggestion is visible

**Expected Results:**
- The autocomplete pop-up should display 'LEGO® Lotus Flowers' as a product suggestion when searching by its SKU '40647'.

#### 1.7 TC-HOME-013 Verify Navigation to Product Detail Page from Autocomplete

**Scenario:** Clicking a product suggestion in the autocomplete pop-up should navigate the user to that product's Product Detail Page (PDP).  
**Priority:** p0 · **Suites:** sanity, regression · **Covers:** R7

**Steps:**
1. Open the home page
2. Click the search icon
3. Type '40647' into the search input box
4. Click the 'LEGO® Lotus Flowers' product suggestion
5. Verify the page lands on the 'LEGO® Lotus Flowers' product detail page
6. Verify the product title matches 'LEGO® Lotus Flowers'

**Expected Results:**
- The user should be navigated to the Product Detail Page for 'LEGO® Lotus Flowers' (URL: /saudi-en/lotus-flowers-40647).

#### 1.8 TC-HOME-014 Verify Behavior for No Search Results (Bug/Enhancement)

**Scenario:** Searching for a non-existent keyword or SKU should ideally show a 'No results found' validation message. Current behavior needs to be verified.  
**Priority:** p2 · **Suites:** regression

**Steps:**
1. Open the home page
2. Click the search icon
3. Type a non-existent keyword 'nonexistentproduct123' into the search input box
4. Press Enter
5. Verify the page lands on the search results page for 'nonexistentproduct123'
6. Verify the heading indicates search results for 'NONEXISTENTPRODUCT123'
7. Verify the empty-results message "We could not find anything for …" is displayed

**Expected Results:**
- The system should ideally display a clear 'No results found' message or similar validation. (As per Q2 answer, this functionality is not currently added and should be logged as a bug/enhancement). The current behavior should be documented.

#### 1.9 TC-HOME-015 Verify Behavior for Empty Search Input and Enter Press

**Scenario:** Pressing Enter with an empty search input box should not perform a search or navigate away from the current page.  
**Priority:** p1 · **Suites:** regression

**Steps:**
1. Open the home page
2. Click the search icon
3. Press Enter with an empty search input box
4. Verify the page remains on the home page
5. Verify the search input box is still visible with its placeholder

**Expected Results:**
- The page should remain on the home page with the search input open, and no search operation should be performed. The page might refresh but should not navigate to a search results page.
