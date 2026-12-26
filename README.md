# Rain Next

A phone weather app that answers one question first: is it going to rain in the next 12 hours?

- **Models:** UK Met Office, ECMWF, DWD ICON, Météo-France, NOAA GFS, KNMI, DMI, Canada GEM and MET Norway. View one at a time, or combined.
- **Combined:** an equal-weight average of the models you tick. The paler bars show the wettest model, and each hour shows how many models agree.
- **Range:** opens on 12 hours. Tap 3 hours to 5 days, or pinch the chart. Views over 2 days group hours together.
- **Offline:** shows the last forecast it loaded, with its time.

It is plain HTML, CSS and JavaScript: no build step, account or API key.

## Put it on your phone

Host this folder on any static HTTPS site. With GitHub Pages: **Settings > Pages > Deploy from a branch**, choose the branch and `/ (root)`. (Pages on a private repository needs a paid GitHub plan.)

Then open the address on your phone:

- **iPhone (Safari):** Share > Add to Home Screen
- **Android (Chrome):** menu > Add to Home screen

## Run and test

    python3 -m http.server 8000   # then open http://localhost:8000
    npm test

## Data

Forecasts and place search come from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Its free service is for non-commercial use, with a daily limit per connection; each refresh makes about ten requests. Your chosen coordinates, rounded to about 1 km, are sent to Open-Meteo. Places and settings are stored only on your phone.

`logic.js` holds the forecast maths, `app.js` the interface and the model list.
