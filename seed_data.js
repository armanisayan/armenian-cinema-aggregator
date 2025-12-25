const fs = require('fs');
const path = require('path');

const OUTPUT_FILE = path.join(__dirname, 'data.json');

const CINEMAS = ['CinemaStar Dalma', 'CinemaStar Rio', 'CinemaStar Megamall', 'KinoPark', 'Moscow Cinema'];
const MOVIES = [
    'Home Alone', 'Die Hard', 'The Grinch', 'Elf', 'The Polar Express',
    'Batman Returns', 'Love Actually', 'Klaus', 'A Christmas Carol'
];
const TIMES = ['10:30', '12:00', '14:45', '16:30', '19:00', '21:15', '23:00'];
const PRICES = ['1500 AMD', '2000 AMD', '2500 AMD', '3500 AMD', '5000 AMD'];
const LANGUAGES = ['AM', 'EN', 'RU'];

function getRandomItem(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

function generateMovies() {
    const movies = [];
    const dates = ['Today', 'Tomorrow', 'Overmorrow'];

    // Generate ~50 screenings
    for (let i = 0; i < 50; i++) {
        movies.push({
            cinema: getRandomItem(CINEMAS),
            movie: getRandomItem(MOVIES),
            date: getRandomItem(dates), // Simplified for now
            time: getRandomItem(TIMES),
            price: getRandomItem(PRICES),
            language: getRandomItem(LANGUAGES),
            link: '#'
        });
    }

    return movies;
}

const data = {
    lastUpdated: new Date().toISOString(),
    movies: generateMovies()
};

fs.writeFileSync(OUTPUT_FILE, JSON.stringify(data, null, 2));
console.log('Seed data generated successfully!');
