const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const { runScraper } = require('./scraper');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.static('public'));

// API Endpoint to get movie data
app.get('/api/movies', (req, res) => {
    const dataPath = path.join(__dirname, 'data.json');
    if (fs.existsSync(dataPath)) {
        const data = fs.readFileSync(dataPath, 'utf8');
        try {
            res.json(JSON.parse(data));
        } catch (e) {
            res.status(500).json({ error: 'Error parsing data' });
        }
    } else {
        res.json({ date: new Date().toISOString(), movies: [] });
    }
});

// Function to remove past movies from data.json
function removePastMovies() {
    const dataPath = path.join(__dirname, 'data.json');
    if (!fs.existsSync(dataPath)) return;
    
    try {
        const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
        const now = new Date(new Date().getTime() + (4 * 60 * 60 * 1000)); // Armenian time
        const todayStr = now.toISOString().split('T')[0];
        const currentHour = now.getUTCHours();
        const currentMin = now.getUTCMinutes();
        
        const validMovies = data.movies.filter(movie => {
            // If movie is for a future date, keep it
            if (movie.date > todayStr) return true;
            
            // If movie is for today, check if time has passed
            if (movie.date === todayStr) {
                const [movieHour, movieMin] = movie.time.split(':').map(Number);
                // Keep if movie time is in the future
                if (movieHour > currentHour || (movieHour === currentHour && movieMin > currentMin)) {
                    return true;
                }
            }
            
            // Otherwise, it's past - remove it
            return false;
        });
        
        data.movies = validMovies;
        data.lastUpdated = new Date().toISOString();
        
        fs.writeFileSync(dataPath, JSON.stringify(data, null, 2));
        console.log(`Removed past movies. ${validMovies.length} movies remaining.`);
    } catch (error) {
        console.error('Error removing past movies:', error);
    }
}

// Schedule daily scrape at 00:00 Armenian time (UTC+4)
// Node-cron runs on server time. Assuming server is set to local time or we adjust.
// '0 0 * * *' runs at midnight. 
// If server time != Armenian time, we might need to adjust cron expression.
// For now, assuming local execution matching user time.
cron.schedule('0 0 * * *', async () => {
    console.log('Running daily scheduled scrape...');
    try {
        await runScraper();
        console.log('Scheduled scrape completed.');
    } catch (error) {
        console.error('Scheduled scrape failed:', error);
    }
});

// Schedule periodic cleanup every 5 minutes to remove past movies
cron.schedule('*/5 * * * *', () => {
    console.log('Running periodic cleanup of past movies...');
    removePastMovies();
});

// Manual trigger for testing (optional)
app.get('/api/scrape', async (req, res) => {
    try {
        await runScraper();
        res.json({ success: true, message: 'Scrape completed' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    // Run initial scrape if data is missing
    if (!fs.existsSync(path.join(__dirname, 'data.json'))) {
        console.log('Data file missing. Running initial scrape...');
        runScraper().catch(console.error);
    }
});
