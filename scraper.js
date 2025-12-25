const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const OUTPUT_FILE = path.join(__dirname, 'data.json');

// --- Configuration ---
const CINEMAS = {
    CINEMA_STAR: {
        'Dalma Garden Mall': 'https://cinemastar.am/en/cinema/cinemastar-dalma-garden-mall',
        'Rio Mall': 'https://cinemastar.am/en/cinema/cinemastar-rio-mall',
        'Megamall': 'https://cinemastar.am/en/cinema/cinemastar-mega-mall'
    },
    KINOPARK: 'https://kinopark.am/en/schedule',
    MOSCOW: 'https://www.moscowcinema.com/en'
};

// --- Helpers ---
const cleanText = (text) => text ? text.replace(/\s+/g, ' ').trim() : '';

function getDateString(dayOffset) {
    // Current time + 4 hours for Armenian Time (UTC+4)
    const d = new Date(new Date().getTime() + (4 * 60 * 60 * 1000));
    d.setUTCDate(d.getUTCDate() + dayOffset);
    return d.toISOString().split('T')[0];
}

function isValidTitle(title) {
    if (!title) return false;
    const t = title.trim();
    if (t.length < 2) return false;
    // Filter out durations like "2h 10m" or "1h 40m"
    if (/^\d+h\s*\d*m?$/i.test(t)) return false;
    // Filter out purely numeric titles (unlikely for real movies unless short)
    if (/^\d+$/.test(t)) return false;
    return true;
}

// Extract original movie language from title (RUS, ARM, ENG, etc.)
function extractMovieLanguage(title) {
    if (!title) return 'ENG'; // Default to English
    const titleUpper = title.toUpperCase();
    
    // Check for language indicators in parentheses or text
    if (titleUpper.includes('(RUS)') || titleUpper.includes('(RU)') || titleUpper.includes('RUSSIAN') || titleUpper.includes('РУС')) {
        return 'RUS';
    } else if (titleUpper.includes('(ARM)') || titleUpper.includes('(HY)') || titleUpper.includes('ARMENIAN') || titleUpper.includes('ՀԱՅ')) {
        return 'ARM';
    } else if (titleUpper.includes('(ENG)') || titleUpper.includes('(EN)') || titleUpper.includes('ENGLISH')) {
        return 'ENG';
    } else if (titleUpper.includes('(FR)') || titleUpper.includes('FRENCH') || titleUpper.includes('FRANÇAIS')) {
        return 'FRA';
    } else if (titleUpper.includes('(SP)') || titleUpper.includes('SPANISH') || titleUpper.includes('ESPAÑOL')) {
        return 'SPA';
    } else if (titleUpper.includes('(IT)') || titleUpper.includes('ITALIAN')) {
        return 'ITA';
    } else if (titleUpper.includes('(DE)') || titleUpper.includes('GERMAN')) {
        return 'DEU';
    }
    
    return 'ENG'; // Default to English if not specified
}

async function autoScroll(page) {
    await page.evaluate(async () => {
        await new Promise((resolve) => {
            let totalHeight = 0;
            const distance = 100;
            const timer = setInterval(() => {
                const scrollHeight = document.body.scrollHeight;
                window.scrollBy(0, distance);
                totalHeight += distance;
                if (totalHeight >= scrollHeight - window.innerHeight) {
                    clearInterval(timer);
                    resolve();
                }
            }, 100);
        });
    });
}

// --- Scrapers ---

/**
 * Scrapes CinemaStar cinemas.
 * Strategy based on user instructions:
 * 1. Visit specific cinema URL (Dalma/Rio/Megamall)
 * 2. Scroll down to find date buttons (ՉՐՔ, ՀՆԳ, ՈՒՐԲ, etc. or Today/Tomorrow/Overmorrow)
 * 3. Click each date tab (Today, Tomorrow, Overmorrow)
 * 4. Extract all movies and their session times/prices
 */
async function scrapeCinemaStar(page, cinemaName, url) {
    console.log(`\n[CinemaStar] ===== Scraping ${cinemaName} =====`);
    try {
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
        await autoScroll(page); // Scroll to load all content
        await new Promise(r => setTimeout(r, 3000)); // Wait for page to fully load
    } catch (e) {
        console.log(`[CinemaStar] Navigation error: ${e.message}`);
        return [];
    }

    const movies = [];

    // Loop through 3 days: Today (0), Tomorrow (1), Overmorrow (2)
    for (let dayIndex = 0; dayIndex < 3; dayIndex++) {
        const dateStr = getDateString(dayIndex);
        console.log(`[CinemaStar] Processing day ${dayIndex} (${dateStr})...`);

        try {
            // For each day, reload the page to ensure clean state (especially important for tomorrow/overmorrow)
            if (dayIndex > 0) {
                console.log(`[CinemaStar] Reloading page for day ${dayIndex}...`);
                await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
                await autoScroll(page);
                await new Promise(r => setTimeout(r, 4000)); // Wait for page to fully load
            }

            // Wait for page to be ready
            await page.waitForSelector('body', { timeout: 10000 }).catch(() => { });

            // Find and click date tabs - improved approach
            const dateTabInfo = await page.evaluate((idx) => {
                // Strategy 1: Look for elements with cursor-pointer class (common for clickable tabs)
                let dateCandidates = Array.from(document.querySelectorAll('a.cursor-pointer, button.cursor-pointer'));
                
                // Strategy 2: Look for elements that might be date tabs by text content
                if (dateCandidates.length === 0) {
                    dateCandidates = Array.from(document.querySelectorAll('a, button, div[role="button"], span[role="button"]'));
                }
                
                // Filter for date-like elements - more lenient matching
                dateCandidates = dateCandidates.filter(el => {
                    const text = (el.innerText || el.textContent || '').trim();
                    const style = window.getComputedStyle(el);
                    const rect = el.getBoundingClientRect();
                    
                    // Must be visible and have reasonable size
                    if (style.display === 'none' || style.visibility === 'hidden') return false;
                    if (rect.width === 0 || rect.height === 0) return false;
                    
                    // Check for date indicators - more patterns
                    const hasDateText = text.match(/(Today|Tomorrow|Overmorrow|Այսօր|Վաղը|Մյուս|ՉՐՔ|ՀՆԳ|ՈՒՐԲ|ՇԲԹ|ՉՐ|ՀՆ|ՈՒ|ՇԲ|ԿԻ|ԵՐ|Չոր|Հինգ|Ուրբ|Շաբ|Կիր|Երկ|Երեք|Եր|Չ|Հ|Ո|Շ|Կ|Ե)/i);
                    const hasDateNumber = text.match(/\d{1,2}\s*(ԴԿՏ|Դեկ|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i);
                    const hasShortDate = text.match(/^\d{1,2}$/); // Just a number like "25", "26"
                    
                    // Check if element looks like a date button
                    // More lenient: accept if it has date text OR is a short number OR has date pattern
                    const looksLikeDate = text.length > 0 && text.length < 40 && (hasDateText || hasDateNumber || hasShortDate);
                    
                    return looksLikeDate;
                });

                // Sort by position (dates are usually in a horizontal row)
                dateCandidates.sort((a, b) => {
                    const rectA = a.getBoundingClientRect();
                    const rectB = b.getBoundingClientRect();
                    // First by Y position (same row), then by X position (left to right)
                    if (Math.abs(rectA.top - rectB.top) > 10) {
                        return rectA.top - rectB.top;
                    }
                    return rectA.left - rectB.left;
                });

                console.log(`Found ${dateCandidates.length} potential date tabs`);
                dateCandidates.forEach((el, i) => {
                    const text = (el.innerText || el.textContent || '').trim();
                    const style = window.getComputedStyle(el);
                    console.log(`  Tab ${i}: "${text}" (color: ${style.color}, bg: ${style.backgroundColor})`);
                });

                // Click the tab at the index
                if (dateCandidates.length > idx && dateCandidates[idx]) {
                    const tab = dateCandidates[idx];
                    tab.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    // Try multiple click methods
                    if (tab.click) {
                        tab.click();
                    } else if (tab.dispatchEvent) {
                        const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
                        tab.dispatchEvent(clickEvent);
                    }
                    return { clicked: true, totalTabs: dateCandidates.length, tabText: (tab.innerText || tab.textContent || '').trim() };
                }
                
                return { clicked: false, totalTabs: dateCandidates.length, tabText: null };
            }, dayIndex);

            if (dateTabInfo.clicked) {
                console.log(`[CinemaStar] ✓ Clicked date tab ${dayIndex}: "${dateTabInfo.tabText}" (found ${dateTabInfo.totalTabs} total tabs)`);
                // Wait for content to load - longer wait for tomorrow/overmorrow
                await new Promise(r => setTimeout(r, 3000));
                
                // Wait for any loading indicators to disappear
                await page.waitForFunction(() => {
                    const loaders = document.querySelectorAll('[class*="loading"], [class*="spinner"], [class*="loader"]');
                    return Array.from(loaders).every(el => window.getComputedStyle(el).display === 'none');
                }, { timeout: 8000 }).catch(() => {});
                
                // Additional wait - especially important for tomorrow/overmorrow
                const waitTime = dayIndex > 0 ? 6000 : 3000; // Longer wait for future dates
                await new Promise(r => setTimeout(r, waitTime));
                
                // Verify content changed by checking if movies are visible
                const hasContent = await page.evaluate(() => {
                    const hasTimes = document.body.innerText.match(/\d{1,2}:\d{2}/);
                    return !!hasTimes;
                });
                
                if (!hasContent && dayIndex > 0) {
                    console.log(`[CinemaStar] Warning: No time patterns found after clicking day ${dayIndex}, waiting longer...`);
                    await new Promise(r => setTimeout(r, 5000));
                }
            } else if (dayIndex === 0) {
                // For today, continue even if we can't click (it might already be selected)
                console.log(`[CinemaStar] Day ${dayIndex} - assuming already selected (found ${dateTabInfo.totalTabs} tabs)`);
            } else {
                console.log(`[CinemaStar] ✗ Could not find/click date tab for day ${dayIndex} (found ${dateTabInfo.totalTabs} tabs)`);
                // Continue anyway - might still be able to scrape what's visible
            }

            // Improved movie extraction - comprehensive approach
            // First verify we're on the right date by checking page content
            const currentDateText = await page.evaluate(() => {
                // Look for active/selected date tab (usually has pink/selected styling)
                const activeTab = Array.from(document.querySelectorAll('a, button')).find(el => {
                    const style = window.getComputedStyle(el);
                    const text = (el.innerText || el.textContent || '').trim();
                    // Check if it looks selected (pink background, different color, etc.)
                    const bgColor = style.backgroundColor;
                    const color = style.color;
                    const isPink = bgColor.includes('rgb(255') || bgColor.includes('pink') || bgColor.includes('#ff');
                    return isPink && text.length < 40;
                });
                return activeTab ? (activeTab.innerText || activeTab.textContent || '').trim() : null;
            });
            
            console.log(`[CinemaStar] Current active tab text: "${currentDateText}"`);
            
            const dayMovies = await page.evaluate((cName, dLabel) => {
                const results = [];
                console.log(`[Browser] Starting movie extraction for ${cName} on ${dLabel}...`);
                
                // Strategy: Find all movie containers/sections, then extract title + sessions from each
                // Pattern 1: Look for common movie container patterns
                let movieContainers = [];
                
                // Try finding containers with movie-like structure
                // Look for elements that contain both a title and time buttons
                const allSections = Array.from(document.querySelectorAll('div, section, article'));
                
                movieContainers = allSections.filter(section => {
                    const text = section.innerText || '';
                    // Must have time patterns (indicating sessions)
                    const hasTimes = text.match(/\d{1,2}:\d{2}/);
                    // Must have some text that could be a movie title
                    const hasTitleLike = text.length > 20 && text.length < 500;
                    return hasTimes && hasTitleLike;
                });

                console.log(`[Browser] Found ${movieContainers.length} potential movie containers`);

                // If no containers found, try finding titles directly
                let titleElements = [];
                if (movieContainers.length === 0) {
                    // Pattern 2: Look for headings or large text elements
                    titleElements = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, a.text-xl, a[class*="title"], a[class*="movie"], div[class*="title"], div[class*="movie"]'));
                    
                    // Pattern 3: Look for any elements with movie-like text
                    if (titleElements.length === 0) {
                        titleElements = Array.from(document.querySelectorAll('a, div, span, p'))
                            .filter(el => {
                                const text = (el.innerText || '').trim();
                                // Filter out: dates, times, prices, navigation items, short/long text
                                if (text.length < 5 || text.length > 80) return false;
                                if (text.match(/^\d{1,2}:\d{2}/)) return false; // Time
                                if (text.match(/^\d+.*AMD/)) return false; // Price
                                if (text.match(/(Today|Tomorrow|Այս|Վաղ|Մյուս|ՉՐՔ|ՀՆԳ|ՈՒՐԲ)/i)) return false; // Dates
                                if (text.match(/(Cinema|Schedule|Screenings|Ֆիլմ|Ցուցադրություն|Screen|Hall)/i)) return false; // Page labels
                                if (text.match(/^(AM|EN|2D|3D)$/i)) return false; // Format labels
                                return true;
                            })
                            .slice(0, 30); // Limit to avoid too many false positives
                    }
                }

                // Process movie containers
                if (movieContainers.length > 0) {
                    movieContainers.forEach(container => {
                        // Find title in container
                        const titleEl = container.querySelector('h1, h2, h3, h4, a.text-xl, a[class*="title"], div[class*="title"]') ||
                                       Array.from(container.querySelectorAll('*')).find(el => {
                                           const text = (el.innerText || '').trim();
                                           return text.length > 5 && text.length < 80 && !text.match(/^\d/);
                                       });
                        
                        if (!titleEl) return;
                        const title = (titleEl.innerText || titleEl.textContent || '').trim();
                        
                        // Validate title
                        if (!title || title.length < 3) return;
                        if (/^\d+h\s*\d*m?$/i.test(title)) return; // Filter durations
                        if (/^\d+$/.test(title)) return; // Filter pure numbers
                        if (title.match(/(Today|Tomorrow|Այս|Վաղ|Մյուս|ՉՐՔ|ՀՆԳ)/i)) return; // Filter dates
                        
                        // Find session buttons/links in this container
                        const sessionButtons = Array.from(container.querySelectorAll('a, button'))
                            .filter(btn => {
                                const text = (btn.innerText || btn.textContent || '').trim();
                                return text.match(/\d{1,2}:\d{2}/); // Must contain time
                            });
                        
                        sessionButtons.forEach(btn => {
                            const btnText = (btn.innerText || btn.textContent || '').trim();
                            const timeMatch = btnText.match(/(\d{1,2}):(\d{2})/);
                            if (timeMatch) { 
                                const hours = timeMatch[1].padStart(2, '0');
                                const minutes = timeMatch[2];
                                const time = `${hours}:${minutes}`;
                                
                                // Extract price
                                const priceMatch = btnText.match(/(\d{3,})/);
                                const price = priceMatch ? `${priceMatch[1]} AMD` : 'N/A';
                                
                                // Get link
                                const link = btn.href || (btn.closest('a')?.href) || '#';
                                
                                // Check for 3D
                                const format = (btnText.includes('3D') || container.innerText.includes('3D')) ? '3D' : '2D';
                                
                                // Extract original movie language from title (inline logic)
                                let originalLang = 'ENG';
                                const titleUpper = title.toUpperCase();
                                if (titleUpper.includes('(RUS)') || titleUpper.includes('(RU)') || titleUpper.includes('RUSSIAN')) {
                                    originalLang = 'RUS';
                                } else if (titleUpper.includes('(ARM)') || titleUpper.includes('(HY)') || titleUpper.includes('ARMENIAN')) {
                                    originalLang = 'ARM';
                                } else if (titleUpper.includes('(ENG)') || titleUpper.includes('(EN)') || titleUpper.includes('ENGLISH')) {
                                    originalLang = 'ENG';
                                }
                                
                                results.push({
                                    cinema: cName,
                                    movie: title,
                                    time: time,
                                    date: dLabel,
                                    price: price,
                                    language: originalLang, // Original movie language (RUS, ARM, ENG, etc.)
                                    format: format,
                                    link: link
                                });
                            }
                        });
                    });
                }

                // Process individual title elements (fallback)
                titleElements.forEach(tEl => {
                    const title = (tEl.innerText || tEl.textContent || '').trim();
                    // Inline validation (isValidTitle logic)
                    if (!title) return;
                    const t = title.trim();
                    if (t.length < 3) return;
                    if (/^\d+h\s*\d*m?$/i.test(t)) return; // Filter durations
                    if (/^\d+$/.test(t)) return; // Filter pure numbers
                    if (t.match(/(Today|Tomorrow|Այս|Վաղ|Մյուս|ՉՐՔ|ՀՆԳ)/i)) return; // Filter dates

                    // Find session container - try multiple approaches
                    let sessionContainer = null;
                    let current = tEl;
                    
                    // Approach 1: Look for flex containers with time buttons
                    for (let k = 0; k < 6; k++) {
                        if (!current) break;
                        const parent = current.parentElement;
                        if (!parent) break;
                        
                        // Look for containers with time-like buttons
                        sessionContainer = parent.querySelector('div.flex.flex-wrap, div[class*="session"], div[class*="time"], div[class*="schedule"]');
                        if (sessionContainer) {
                            const hasTimeButtons = sessionContainer.querySelectorAll('a, button').length > 0;
                            if (hasTimeButtons) break;
                        }
                        current = parent;
                    }
                    
                    // Approach 2: Look for sibling elements with time patterns
                    if (!sessionContainer) {
                        let sibling = tEl.nextElementSibling;
                        for (let s = 0; s < 3; s++) {
                            if (!sibling) break;
                            if (sibling.innerText && sibling.innerText.match(/\d{1,2}:\d{2}/)) {
                                sessionContainer = sibling;
                                break;
                            }
                            sibling = sibling.nextElementSibling;
                        }
                    }

                    // Extract sessions from container or nearby elements
                    if (sessionContainer) {
                        const sessEls = Array.from(sessionContainer.querySelectorAll('a, button'))
                            .filter(el => {
                                const text = (el.innerText || '').trim();
                                return text.match(/\d{1,2}:\d{2}/); // Must contain time
                            });
                        
                        sessEls.forEach(s => {
                            const stext = (s.innerText || s.textContent || '').trim();
                            const timeMatch = stext.match(/(\d{1,2}):(\d{2})/);
                            if (timeMatch) {
                                // Format time as HH:MM
                                const hours = timeMatch[1].padStart(2, '0');
                                const minutes = timeMatch[2];
                                const time = `${hours}:${minutes}`;
                                
                                // Extract price (look for numbers that could be prices)
                                const priceMatch = stext.match(/(\d{3,})/); // 3+ digits for price
                                const price = priceMatch ? `${priceMatch[1]} AMD` : 'N/A';
                                
                                // Get link
                                const link = s.href || (s.closest('a')?.href) || '#';
                                
                                // Check for 3D
                                const format = (stext.includes('3D') || sessionContainer.innerText.includes('3D')) ? '3D' : '2D';
                                
                                // Extract original movie language from title
                                const originalLang = extractMovieLanguage(title);
                                
                                results.push({
                                    cinema: cName,
                                    movie: title,
                                    time: time,
                                    date: dLabel,
                                    price: price,
                                    language: originalLang, // Original movie language
                                    format: format,
                                    link: link,
                                });
                            }
                        });
                    } else {
                        // Fallback: if no container found, look for time buttons in the same parent
                        const parent = tEl.closest('div, section, article');
                        if (parent) {
                            const allLinks = Array.from(parent.querySelectorAll('a, button'));
                            allLinks.forEach(s => {
                                const stext = (s.innerText || '').trim();
                                const timeMatch = stext.match(/(\d{1,2}):(\d{2})/);
                                if (timeMatch && stext.length < 50) { // Avoid matching the title itself
                                    const hours = timeMatch[1].padStart(2, '0');
                                    const minutes = timeMatch[2];
                                    const time = `${hours}:${minutes}`;
                                    const priceMatch = stext.match(/(\d{3,})/);
                                    const price = priceMatch ? `${priceMatch[1]} AMD` : 'N/A';
                                    const link = s.href || '#';
                                    const format = stext.includes('3D') ? '3D' : '2D';
                                    
                                    // Extract original movie language from title
                                    const originalLang = extractMovieLanguage(title);
                                    
                                    results.push({
                                        cinema: cName,
                                        movie: title,
                                        time: time,
                                        date: dLabel,
                                        price: price,
                                        language: originalLang, // Original movie language
                                        format: format,
                                        link: link,
                                        siteLang: lang
                                    });
                                }
                            });
                        }
                    }
                });
                
                console.log(`[Browser] Extracted ${results.length} total sessions from ${cName} for ${dLabel}`);
                return results;
            }, cinemaName, dateStr);

            // Filter out invalid results
            const validMovies = dayMovies.filter(m => {
                if (!m.movie || m.movie.length < 3) return false;
                if (m.time === '00:00') return false;
                if (!isValidTitle(m.movie)) return false;
                return true;
            });
            
            // Remove duplicates from this day
            const seen = new Set();
            const uniqueMovies = validMovies.filter(m => {
                const key = `${m.movie}|${m.time}|${m.cinema}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
            
            movies.push(...uniqueMovies);
            console.log(`[CinemaStar] ✓ Day ${dayIndex} (${dateStr}): Found ${uniqueMovies.length} unique sessions for ${cinemaName}`);

        } catch (e) {
            console.log(`[CinemaStar] ✗ Error on day ${dayIndex}: ${e.message}`);
        }
    }
    
    console.log(`[CinemaStar] ✓ Total: ${movies.length} sessions scraped from ${cinemaName}\n`);
    return movies;
}

// KinoPark scraper - improved date tab clicking
async function scrapeKinoPark(page) {
    const url = CINEMAS.KINOPARK;
    console.log(`[KinoPark] Scraping...`);
    const movies = [];

    try {
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
        await new Promise(r => setTimeout(r, 3000)); // Wait for page to fully load

        // 1. Get Date Items - try multiple selector patterns
        const dateSelectors = [
            'div[class*="DateSwiper_dateItem"]',
            'div[class*="dateItem"]',
            'div[class*="Date"]',
            'button[class*="date"]',
            'a[class*="date"]'
        ];
        
        let dateItemsSelector = null;
        for (const sel of dateSelectors) {
            try {
                await page.waitForSelector(sel, { timeout: 5000 });
                dateItemsSelector = sel;
                break;
            } catch (e) {
                continue;
            }
        }

        if (!dateItemsSelector) {
            console.log("[KinoPark] Could not find date selector, trying fallback...");
            // Fallback: look for any clickable elements that might be dates
            dateItemsSelector = 'div, button, a';
        }

        // We will loop through the first 3 dates (Today, Tomorrow, Overmorrow)
        for (let i = 0; i < 3; i++) {
            const dateStr = getDateString(i);

            if (i > 0) {
                // Click the date - improved logic
                const clicked = await page.evaluate((idx, sel) => {
                    // Try the specific selector first
                    let dates = Array.from(document.querySelectorAll(sel));
                    
                    // Filter to find date-like elements
                    dates = dates.filter(el => {
                        const text = (el.innerText || el.textContent || '').trim();
                        const rect = el.getBoundingClientRect();
                        // Must be visible and contain date-like text
                        return rect.width > 0 && rect.height > 0 && 
                               (text.match(/\d/) || text.match(/(Today|Tomorrow|Այս|Վաղ|Մյուս|ՉՐ|ՀՆԳ|ՈՒՐԲ)/i));
                    });
                    
                    // Sort by position (dates are usually in a horizontal row)
                    dates.sort((a, b) => {
                        const rectA = a.getBoundingClientRect();
                        const rectB = b.getBoundingClientRect();
                        return rectA.left - rectB.left;
                    });
                    
                    if (dates[idx]) {
                        dates[idx].click();
                        return true;
                    }
                    return false;
                }, i, dateItemsSelector);

                if (clicked) {
                    await new Promise(r => setTimeout(r, 5000)); // Longer wait for KP to load new date
                } else {
                    console.log(`[KinoPark] Could not click date tab ${i}, continuing anyway...`);
                    // Continue to try scraping what's visible
                }
            }

            // 2. Loop through movies - improved selector
            const movieSelectors = [
                'div[class*="ChooseFilmPicker_moviesItem"]',
                'div[class*="moviesItem"]',
                'div[class*="movie"]',
                'button[class*="movie"]',
                'a[class*="movie"]'
            ];
            
            let movieItemSelector = null;
            for (const sel of movieSelectors) {
                try {
                    await page.waitForSelector(sel, { timeout: 3000 });
                    movieItemSelector = sel;
                    break;
                } catch (e) {
                    continue;
                }
            }

            if (!movieItemSelector) {
                console.log(`[KinoPark] No movie selector found for day ${i}, skipping...`);
                continue;
            }

            // Get movie count
            const movieCount = await page.evaluate((sel) => {
                return document.querySelectorAll(sel).length;
            }, movieItemSelector);

            console.log(`[KinoPark] Found ${movieCount} movies for day ${i}`);

            for (let m = 0; m < movieCount; m++) {
                try {
                    // Click Movie
                    await page.evaluate((idx, sel) => {
                        const items = document.querySelectorAll(sel);
                        if (items[idx]) {
                            items[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
                            items[idx].click();
                        }
                    }, m, movieItemSelector);

                    await new Promise(r => setTimeout(r, 1500)); // Wait for UI update

                    // Get Movie Title - improved extraction
                    const title = await page.evaluate((idx, sel) => {
                        const items = document.querySelectorAll(sel);
                        if (!items[idx]) return 'Unknown';
                        
                        // Try multiple ways to get title
                        const item = items[idx];
                        const p = item.querySelector('p[class*="ChooseFilmPicker_movieTitle"], p[class*="movieTitle"], p[class*="title"]');
                        if (p) return p.innerText.trim();
                        
                        // Fallback: get first meaningful text
                        const text = item.innerText || item.textContent || '';
                        const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
                        for (const line of lines) {
                            if (line.length > 3 && line.length < 100 && !line.match(/^\d/)) {
                                return line;
                            }
                        }
                        return 'Unknown';
                    }, m, movieItemSelector);

                    // Inline validation (isValidTitle logic)
                    if (title === 'Unknown' || !title || title.trim().length < 2) {
                        continue; // Skip invalid titles
                    }
                    const t = title.trim();
                    if (/^\d+h\s*\d*m?$/i.test(t) || /^\d+$/.test(t)) {
                        continue; // Skip durations and pure numbers
                    }

                    // 3. Scrape Sessions (Main area) - improved selector
                    const sessionSelectors = [
                        'div[class*="SessionCard_sessionsItem"]',
                        'div[class*="sessionsItem"]',
                        'div[class*="session"]',
                        'a[class*="session"]',
                        'button[class*="session"]'
                    ];
                    
                    let sessionSelector = null;
                    for (const sel of sessionSelectors) {
                        const count = await page.evaluate((s) => {
                            return document.querySelectorAll(s).length;
                        }, sel);
                        if (count > 0) {
                            sessionSelector = sel;
                            break;
                        }
                    }

                    if (!sessionSelector) {
                        // Fallback: look for any elements with time patterns
                        sessionSelector = 'div, a, button';
                    }

                    const sessions = await page.evaluate((titleVal, dateVal, sSel) => {
                        const items = Array.from(document.querySelectorAll(sSel));
                        const results = [];
                        
                        items.forEach(item => {
                            const text = (item.innerText || item.textContent || '').trim();
                            
                            // Must contain a time pattern
                            const timeMatch = text.match(/(\d{1,2}):(\d{2})/);
                            if (!timeMatch) return;
                            
                            // Format time
                            const hours = timeMatch[1].padStart(2, '0');
                            const minutes = timeMatch[2];
                            const time = `${hours}:${minutes}`;
                            
                            // Extract price (3+ digits)
                            const priceMatch = text.match(/(\d{3,})/);
                            const price = priceMatch ? `${priceMatch[1]} AMD` : 'N/A';
                            
                            // Get link
                            const linkA = item.querySelector('a') || item.closest('a');
                            const link = linkA ? linkA.href : window.location.href;
                            
                            // Check for 3D
                            const format = text.includes('3D') ? '3D' : '2D';
                            
                            // Extract original movie language from title (inline logic)
                            let originalLang = 'ENG';
                            const titleUpper = titleVal.toUpperCase();
                            if (titleUpper.includes('(RUS)') || titleUpper.includes('(RU)') || titleUpper.includes('RUSSIAN')) {
                                originalLang = 'RUS';
                            } else if (titleUpper.includes('(ARM)') || titleUpper.includes('(HY)') || titleUpper.includes('ARMENIAN')) {
                                originalLang = 'ARM';
                            } else if (titleUpper.includes('(ENG)') || titleUpper.includes('(EN)') || titleUpper.includes('ENGLISH')) {
                                originalLang = 'ENG';
                            }
                            
                            results.push({
                                cinema: 'KinoPark',
                                movie: titleVal,
                                time: time,
                                date: dateVal,
                                price: price,
                                language: originalLang, // Original movie language
                                format: format,
                                link: link
                            });
                        });
                        
                        return results;
                    }, title, dateStr, sessionSelector);

                    // Filter valid sessions (inline validation)
                    const validSessions = sessions.filter(s => {
                        if (s.time === '00:00') return false;
                        const movie = s.movie || '';
                        if (!movie || movie.trim().length < 2) return false;
                        const t = movie.trim();
                        if (/^\d+h\s*\d*m?$/i.test(t) || /^\d+$/.test(t)) return false;
                        return true;
                    });
                    movies.push(...validSessions);

                } catch (err) {
                    console.log(`[KinoPark] Error movie index ${m}: ${err.message}`);
                }
            }
            
            console.log(`[KinoPark] Scraped ${movies.length} total sessions so far for day ${i}`);
        }

    } catch (e) {
        console.error(`[KinoPark] Error: ${e.message}`);
    }
    return movies;
}

async function scrapeMoscow(page) {
    const url = CINEMAS.MOSCOW;
    console.log(`[Moscow] Scraping...`);
    const movies = [];

    try {
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
        await autoScroll(page);

        const dateItemsSelector = 'li.Schedule-date__item';
        await page.waitForSelector(dateItemsSelector, { timeout: 10000 }).catch(() => { });

        for (let i = 0; i < 3; i++) {
            const dateStr = getDateString(i);

            if (i > 0) {
                const clicked = await page.evaluate((idx, sel) => {
                    const items = document.querySelectorAll(sel);
                    if (items[idx]) {
                        items[idx].querySelector('button')?.click();
                        if (!items[idx].querySelector('button')) items[idx].click();
                        return true;
                    }
                    return false;
                }, i, dateItemsSelector);

                if (clicked) await new Promise(r => setTimeout(r, 2000));
            }

            await page.waitForSelector('tr', { timeout: 5000 }).catch(() => { });

            const dayMovies = await page.evaluate((cName, dLabel) => {
                const rows = Array.from(document.querySelectorAll('tr'));
                const results = [];
                rows.forEach(row => {
                    try {
                        const titleEl = row.querySelector('td.ScheduleTable__movie a.light-txt');
                        if (!titleEl) return;

                        const title = titleEl.innerText.trim();
                        const link = titleEl.href;

                        const timeEl = row.querySelector('td.ScheduleTable__time');
                        let time = '00:00';
                        if (timeEl) {
                            // Fix: "13:30 13:30" -> match first time pattern
                            const tm = timeEl.innerText.match(/\d{2}:\d{2}/);
                            if (tm) time = tm[0];
                        }

                        const priceEl = row.querySelector('td.ScheduleTable__price');
                        let price = 'N/A';
                        if (priceEl) {
                            const pm = priceEl.innerText.match(/(\d+)/);
                            if (pm) price = `${pm[1]} AMD`;
                        }

                        // Extract original movie language from title (inline logic)
                        let originalLang = 'ENG';
                        const titleUpper = title.toUpperCase();
                        if (titleUpper.includes('(RUS)') || titleUpper.includes('(RU)') || titleUpper.includes('RUSSIAN')) {
                            originalLang = 'RUS';
                        } else if (titleUpper.includes('(ARM)') || titleUpper.includes('(HY)') || titleUpper.includes('ARMENIAN')) {
                            originalLang = 'ARM';
                        } else if (titleUpper.includes('(ENG)') || titleUpper.includes('(EN)') || titleUpper.includes('ENGLISH')) {
                            originalLang = 'ENG';
                        }
                        
                        results.push({
                            cinema: 'Moscow Cinema',
                            movie: title,
                            time: time,
                            date: dLabel,
                            price: price,
                            language: originalLang, // Original movie language
                            format: '2D',
                            link: link
                        });
                    } catch (err) { }
                });
                return results;
            }, 'Moscow Cinema', dateStr);

            movies.push(...dayMovies);
        }

    } catch (e) {
        console.error(`[Moscow] Error: ${e.message}`);
    }
    return movies;
}


async function runScraper() {
    console.log('Starting Scraper...');
    
    // Try to use system Chrome if available (macOS/Linux)
    let executablePath = null;
    const systemChromePaths = [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium'
    ];
    
    for (const path of systemChromePaths) {
        try {
            if (fs.existsSync(path)) {
                executablePath = path;
                console.log(`Using system Chrome at: ${path}`);
                break;
            }
        } catch (e) {
            // Continue to next path
        }
    }
    
    const browser = await puppeteer.launch({
        headless: "new",
        executablePath: executablePath || undefined, // Use system Chrome if found, otherwise let Puppeteer find it
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--window-size=1366,768']
    });

    const page = await browser.newPage();
    // Block images/fonts to speed up
    await page.setRequestInterception(true);
    page.on('request', (req) => {
        if (['image', 'stylesheet', 'font'].includes(req.resourceType())) {
            req.abort();
        } else {
            req.continue();
        }
    });

    let allData = [];
    
    console.log('\n========== STARTING FULL SCRAPE ==========\n');
    
    // 1. CinemaStar - Multiple Malls
    for (const [mallName, url] of Object.entries(CINEMAS.CINEMA_STAR)) {
        const csMovies = await scrapeCinemaStar(page, mallName, url);
        allData.push(...csMovies);
        console.log(`[Summary] ${mallName}: ${csMovies.length} sessions`);
    }

    // 2. KinoPark
    const kpMovies = await scrapeKinoPark(page);
    allData.push(...kpMovies);
    console.log(`[Summary] KinoPark: ${kpMovies.length} sessions`);

    // 3. Moscow Cinema
    const moscowMovies = await scrapeMoscow(page);
    allData.push(...moscowMovies);
    console.log(`[Summary] Moscow Cinema: ${moscowMovies.length} sessions`);
    
    console.log(`\n========== SCRAPING COMPLETE ==========`);
    console.log(`Total raw data collected: ${allData.length} sessions\n`);

    await browser.close();

    // --- Cleanup & Deduplicate ---
    console.log(`Filtering and Deduplicating ${allData.length} records...`);

    // 1. Filter junk
    const validMovies = allData.filter(m => isValidTitle(m.movie) && m.time !== '00:00');

    // 2. Deduplicate
    const seen = new Set();
    const uniqueMovies = [];

    validMovies.forEach(m => {
        // Key: Cinema + Date + Time + Title (normalized)
        const key = `${m.cinema}|${m.date}|${m.time}|${m.movie.toLowerCase().trim()}`;
        if (!seen.has(key)) {
            seen.add(key);
            uniqueMovies.push(m);
        }
    });

    // Sort movies by date, then by time (earliest first)
    uniqueMovies.sort((a, b) => {
        // First sort by date
        if (a.date !== b.date) {
            return a.date.localeCompare(b.date);
        }
        // Then sort by time
        const [hA, mA] = a.time.split(':').map(Number);
        const [hB, mB] = b.time.split(':').map(Number);
        return (hA * 60 + mA) - (hB * 60 + mB);
    });
    
    const output = {
        lastUpdated: new Date().toISOString(),
        movies: uniqueMovies
    };

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2));
    
    // Print summary by cinema
    const byCinema = {};
    uniqueMovies.forEach(m => {
        byCinema[m.cinema] = (byCinema[m.cinema] || 0) + 1;
    });
    
    console.log(`\n========== FINAL SUMMARY ==========`);
    console.log(`Total unique screenings: ${uniqueMovies.length}`);
    console.log(`Breakdown by cinema:`);
    Object.entries(byCinema).forEach(([cinema, count]) => {
        console.log(`  - ${cinema}: ${count} sessions`);
    });
    console.log(`\nData saved to: ${OUTPUT_FILE}`);
    console.log(`\n✅ Scrape Complete! You can now start the server with: npm start\n`);
}

if (require.main === module) {
    runScraper();
}

module.exports = { runScraper };
