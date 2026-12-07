# Rowing Lineup Builder — Version 1

A browser-based rowing roster and lineup tool built with HTML, CSS, and JavaScript.

## Files
- `index.html` — page structure
- `styles.css` — visual design
- `app.js` — athlete storage, scoring, lineup generation, and drag/drop editing

## Run locally
Open `index.html` in a modern browser.

## Publish with GitHub Pages
1. Create a new GitHub repository (for example, `rowing-lineup-builder`).
2. Extract this ZIP on your computer.
3. Upload `index.html`, `styles.css`, `app.js`, and `README.md` to the repository root. Do not upload only the ZIP file.
4. Open **Settings → Pages**.
5. Under **Build and deployment**, choose **Deploy from a branch**.
6. Choose branch `main` and folder `/ (root)`, then save.
7. Wait for GitHub Pages to publish the website.

## Version 1 features
- Athlete profiles for rowers and coxswains.
- Athlete fields: name, weight, height, 2K, 5K, max watts, technical ability, port/starboard/both, regular seat, availability, intensity eligibility, and notes.
- Training intensity options: UT2, AT, and Race Pace.
- Boat choices and coach-controlled ranking order, with the ability to add more crews.
- Boat hierarchy strategy and mixed/balanced strategy.
- Adjustable performance priorities for watts, technique, 2K, 5K, and regular seat preference.
- Alternating port/starboard seat assignments, configurable by starting side.
- Coxswain assignment for coxed boats.
- Drag-and-drop lineup editing, saved lineups, and JSON backup/import.

## Important notes
- Data is stored in browser local storage. It does not sync across computers or browsers.
- Use **Export data** regularly to download a backup. **Import data** restores a backup.
- This first version uses a heuristic scoring and assignment method. It is a decision-support tool, not a scientifically validated prediction of boat speed.
- Side compatibility and intensity eligibility are enforced during generation and when dragging athletes into seats.
- Avoid entering sensitive medical details into a publicly accessible website. Use only the minimum eligibility notes needed by the coach.
