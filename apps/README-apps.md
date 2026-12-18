# EasySchematic jako aplikacja (macOS + Android)

Ten folder zawiera dwie „nakładki” na webową wersję EasySchematic 0.45.0:

- `desktop/` — aplikacja na Maca (Electron), plik `.dmg` dla Apple Silicon i Intel
- `mobile/` — aplikacja na Androida (Capacitor), plik `.apk`

Zmiany w samym kodzie (aktywne tylko przy buildzie z `VITE_APP_SHELL=1`, strona www działa jak dotąd):
- `src/main.tsx` — aplikacja otwiera się od razu w edytorze (bez strony powitalnej) i nie rejestruje service workera
- `src/nativeDownloadShim.ts` — na Androidzie eksport (zapis projektu, PDF, PNG, raporty) otwiera systemowe menu „Udostępnij”, z którego można zapisać plik w Plikach / na Dysku albo go wysłać

## Najprościej: zbuduj w chmurze (GitHub Actions, za darmo)

1. Zrób fork https://github.com/duremovich/EasySchematic na swoim koncie GitHub.
2. Wgraj do forka zawartość tej paczki (folder `apps/`, `src/main.tsx`, `src/nativeDownloadShim.ts`, `.github/workflows/build-apps.yml`) — z zachowaniem ścieżek.
3. W forku: zakładka **Actions** → włącz workflowy → **Build apps (Android APK + macOS DMG)** → **Run workflow**.
4. Po ok. 10–15 minutach w podsumowaniu przebiegu pojawią się do pobrania `EasySchematic-android` (APK) i `EasySchematic-macOS` (DMG).
   Jeśli wypchniesz tag `v…` (np. `v0.45.0-app`), pliki trafią też do zakładki Releases.

## Albo lokalnie na MacBooku

Potrzebny Node.js 24 (`brew install node`).

```bash
# w głównym folderze repo
npm ci
VITE_APP_SHELL=1 npm run build

# Mac
cd apps/desktop && npm ci && npm run dist:mac     # → apps/desktop/release/*.dmg
#   (szybki test bez pakowania: npm start)

# Android (wymaga Android Studio + JDK 21)
cd ../mobile && npm ci
npx cap add android && npx capacitor-assets generate --android && npx cap sync android
cd android && ./gradlew assembleDebug             # → app/build/outputs/apk/debug/app-debug.apk
```

## Instalacja

**Mac:** aplikacja nie jest podpisana certyfikatem Apple, więc za pierwszym razem macOS ją zablokuje.
Przeciągnij EasySchematic do Aplikacji, spróbuj otworzyć, potem Ustawienia systemowe → Prywatność i ochrona → „Otwórz mimo to”.
Alternatywnie w Terminalu: `xattr -cr /Applications/EasySchematic.app`.

**Android:** skopiuj APK na telefon i otwórz go; system poprosi o zgodę na instalację z nieznanego źródła.
To build „debug” — działa normalnie, tylko nie nadaje się do wrzucenia do Google Play.

## Ograniczenia

- Funkcje chmurowe (logowanie, szablony z serwera, link do udostępnienia) zależą od api.easyschematic.live i mogą nie działać z aplikacji, bo serwer może nie akceptować zapytań spoza swojej domeny. Praca lokalna, autozapis i wbudowana biblioteka urządzeń działają offline.
- Aktualizacje nie przychodzą same — przy nowej wersji EasySchematic trzeba zbudować aplikację ponownie.
- EasySchematic jest na licencji AGPL-3.0: do użytku własnego bez problemu; jeśli będziesz rozdawać zbudowane pliki, udostępnij też kod źródłowy (fork na GitHubie to spełnia).
