document.addEventListener('DOMContentLoaded', () => {
    lucide.createIcons();

    let allMovies = [];
    let dateMap = {}; // Store date mappings globally
    const elements = {
        grid: document.getElementById('moviesGrid'),
        search: document.getElementById('searchInput'),
        cinema: document.getElementById('cinemaFilter'),
        movieSelect: document.getElementById('movieFilter'),
        time: document.getElementById('timeFilter'),
        price: document.getElementById('priceFilter'),
        dayBtns: document.querySelectorAll('.day-btn')
    };

    // Active filters (what user has selected)
    let activeFilters = {
        search: '',
        cinema: 'all',
        movie: 'all',
        time: 'all',
        price: 'all',
        day: 'today'
    };
    
    // Pending filters (what user is currently selecting, not yet applied)
    let pendingFilters = {
        search: '',
        cinema: 'all',
        movie: 'all',
        time: 'all',
        price: 'all',
        day: 'today'
    };

    // --- Fetch Data ---
    async function init() {
        try {
            const res = await fetch('/api/movies');
            const data = await res.json();
            allMovies = data.movies || [];
            
            console.log(`Loaded ${allMovies.length} movies from server`);
            console.log(`Sample movies:`, allMovies.slice(0, 3));

            // Populate Movie Filter
            populateMovieFilter();

            // Calculate Absolute Dates for UI
            const today = new Date();
            const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
            const overmorrow = new Date(today); overmorrow.setDate(today.getDate() + 2);

            const getYMD = (d) => d.toISOString().split('T')[0];

            // Store mapped dates globally for button logic
            dateMap = {
                'today': getYMD(today),
                'tomorrow': getYMD(tomorrow),
                'overmorrow': getYMD(overmorrow)
            };

            // Auto-Switch Date if "Today" (absolute date) is empty
            const todayStr = state.dateMap['today'];
            const tomorrowStr = state.dateMap['tomorrow'];
            const overmorrowStr = state.dateMap['overmorrow'];

            const todayCount = allMovies.filter(m => m.date === todayStr).length;
            const tomorrowCount = allMovies.filter(m => m.date === tomorrowStr).length;
            const overmorrowCount = allMovies.filter(m => m.date === overmorrowStr).length;

            if (todayCount === 0) {
                if (tomorrowCount > 0) {
                    activeFilters.day = 'tomorrow';
                    pendingFilters.day = 'tomorrow';
                    updateDateButtons('tomorrow');
                } else if (overmorrowCount > 0) {
                    activeFilters.day = 'overmorrow';
                    pendingFilters.day = 'overmorrow';
                    updateDateButtons('overmorrow');
                }
            }

            // Initial Render
            render();
        } catch (e) {
            elements.grid.innerHTML = '<div class="loading">Failed to load data. Please check server.</div>';
        }
    }

    function updateDateButtons(activeDay) {
        elements.dayBtns.forEach(btn => {
            if (btn.dataset.day === activeDay) btn.classList.add('active');
            else btn.classList.remove('active');
        });
    }

    // --- Helpers ---
    function populateMovieFilter() {
        // Extract unique movie titles
        const titles = [...new Set(allMovies.map(m => m.movie))].sort();

        elements.movieSelect.innerHTML = '<option value="all">All Movies</option>';
        titles.forEach(title => {
            const opt = document.createElement('option');
            opt.value = title;
            opt.textContent = title;
            elements.movieSelect.appendChild(opt);
        });
    }

    function parseTime(timeStr) {
        if (!timeStr) return 0;
        const [h, m] = timeStr.split(':').map(Number);
        return h;
    }

    function parsePrice(priceStr) {
        if (!priceStr) return 0;
        return parseInt(priceStr.replace(/\D/g, '')) || 0;
    }

    // --- Render Logic ---
    function render() {
        elements.grid.innerHTML = '';

        // Use ACTIVE filters (not pending) for rendering
        // Resolve current state day to absolute date
        const targetDate = dateMap ? dateMap[activeFilters.day] : new Date().toISOString().split('T')[0];

        // --- Real-time Timing Bits ---
        const armNow = new Date(new Date().getTime() + (4 * 60 * 60 * 1000));
        const todayAbsolute = new Date(armNow).toISOString().split('T')[0];
        const currentHour = armNow.getUTCHours();
        const currentMin = armNow.getUTCMinutes();

        // Filter using ACTIVE filters
        const filtered = allMovies.filter(item => {
            // 1. Day Match (Absolute Date) - filter by selected day
            if (item.date !== targetDate) return false;

            // 3. Search
            const searchLower = activeFilters.search.toLowerCase();
            if (activeFilters.search && !item.movie.toLowerCase().includes(searchLower) && !item.cinema.toLowerCase().includes(searchLower)) {
                return false;
            }

            // 4. Cinema Filter - improved matching
            if (activeFilters.cinema !== 'all') {
                // Check if cinema name includes the filter or vice versa
                const cinemaMatch = item.cinema.toLowerCase().includes(activeFilters.cinema.toLowerCase()) ||
                                   activeFilters.cinema.toLowerCase().includes(item.cinema.toLowerCase());
                if (!cinemaMatch) return false;
            }

            // 5. Movie Filter
            if (activeFilters.movie !== 'all' && item.movie !== activeFilters.movie) return false;

            // 6. Time Filter
            if (activeFilters.time !== 'all') {
                const h = parseTime(item.time);
                if (activeFilters.time === 'morning' && (h < 10 || h >= 14)) return false;
                if (activeFilters.time === 'day' && (h < 14 || h >= 18)) return false;
                if (activeFilters.time === 'evening' && (h < 18 || h >= 22)) return false;
                if (activeFilters.time === 'late' && h < 22) return false;
            }

            // 7. Price Filter
            if (activeFilters.price !== 'all') {
                const p = parsePrice(item.price);
                if (activeFilters.price === 'low' && p >= 2000) return false;
                if (activeFilters.price === 'medium' && (p < 2000 || p > 4000)) return false;
                if (activeFilters.price === 'high' && p <= 4000) return false;
            }

            // 8. Real-time filtering: Hide past movies for "Today"
            if (item.date === todayAbsolute && activeFilters.day === 'today') {
                const [itemHour, itemMin] = item.time.split(':').map(Number);
                if (itemHour < currentHour || (itemHour === currentHour && itemMin <= currentMin)) {
                    return false; // Movie has already started or passed
                }
            }

            return true;
        });

        console.log(`Filtered to ${filtered.length} movies (from ${allMovies.length} total)`);
        
        if (filtered.length === 0) {
            elements.grid.innerHTML = '<div class="loading">No screenings found for this criteria. Try changing filters or selecting a different day/language.</div>';
            return;
        }

        // Sort by Time (earliest to latest)
        filtered.sort((a, b) => {
            const timeA = parseTime(a.time);
            const timeB = parseTime(b.time);
            if (timeA !== timeB) return timeA - timeB;
            // If same hour, compare minutes
            const [hA, mA] = a.time.split(':').map(Number);
            const [hB, mB] = b.time.split(':').map(Number);
            return (hA * 60 + mA) - (hB * 60 + mB);
        });

        // Render Cards
        filtered.forEach(movie => {
            // Cards are now LINKS (<a>) as per user request
            const card = document.createElement('a');
            card.className = 'movie-card';

            // Allow opening link in new tab
            card.href = movie.link && movie.link !== '#' ? movie.link : '#';
            if (card.href !== '#') card.target = '_blank';

            // Format Badge (2D/3D)
            const formatBadge = movie.format ? `<span class="tag">${movie.format}</span>` : '';

            card.innerHTML = `
                <div class="card-top">
                    <div class="card-cinema">
                        <i data-lucide="map-pin" style="width:12px"></i>
                        ${movie.cinema}
                    </div>
                    <div class="card-title">${movie.movie}</div>
                    <div class="meta-row">
                        ${formatBadge}
                        <span class="tag">${movie.language || 'ENG'}</span>
                    </div>
                </div>
                <div class="card-details">
                    <div class="time-badge">${movie.time}</div>
                    <div class="price-badge">${movie.price}</div>
                </div>
            `;
            elements.grid.appendChild(card);
        });

        lucide.createIcons();
    }

    // --- Listeners ---
    // Update PENDING filters (not active until Apply is clicked)
    elements.search.addEventListener('input', (e) => { 
        pendingFilters.search = e.target.value; 
        // Search can update immediately for better UX
        activeFilters.search = e.target.value;
        render();
    });

    elements.cinema.addEventListener('change', (e) => { 
        pendingFilters.cinema = e.target.value; 
    });
    
    elements.movieSelect.addEventListener('change', (e) => { 
        pendingFilters.movie = e.target.value; 
    });
    
    elements.time.addEventListener('change', (e) => { 
        pendingFilters.time = e.target.value; 
    });
    
    elements.price.addEventListener('change', (e) => { 
        pendingFilters.price = e.target.value; 
    });

    // Day buttons apply immediately (not a filter, just view change)
    elements.dayBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            elements.dayBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            activeFilters.day = btn.dataset.day;
            pendingFilters.day = btn.dataset.day;
            render();
        });
    });

    
    // Apply Filters Button
    const applyBtn = document.getElementById('applyFiltersBtn');
    const resetBtn = document.getElementById('resetFiltersBtn');
    
    if (applyBtn) {
        applyBtn.addEventListener('click', () => {
            // Copy pending filters to active filters
            activeFilters.cinema = pendingFilters.cinema;
            activeFilters.movie = pendingFilters.movie;
            activeFilters.time = pendingFilters.time;
            activeFilters.price = pendingFilters.price;
            render();
        });
    }
    
    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            // Reset all filters
            pendingFilters.cinema = 'all';
            pendingFilters.movie = 'all';
            pendingFilters.time = 'all';
            pendingFilters.price = 'all';
            activeFilters.cinema = 'all';
            activeFilters.movie = 'all';
            activeFilters.time = 'all';
            activeFilters.price = 'all';
            
            // Update UI
            elements.cinema.value = 'all';
            elements.movieSelect.value = 'all';
            elements.time.value = 'all';
            elements.price.value = 'all';
            
            render();
        });
    }

    init();

    // Periodic refresh every 5 minutes to hide past movies
    setInterval(() => {
        console.log("Auto-refreshing UI...");
        render();
    }, 5 * 60 * 1000);
});
