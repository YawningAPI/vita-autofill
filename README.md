![Vita: fills in the job application, you press submit](docs/images/banner.png)

# Vita

A Chrome extension that fills in job applications from your saved profile, answers and resumes. It fills the page you are on, then stops. You check it and submit it yourself.

![Vita beside an application form it has just filled](docs/images/autofill.png)

- Works on Greenhouse, Lever, Workday, Ashby and many other application sites, but not LinkedIn Easy Apply
- Picks the resume and cover letter that match the job from your own folders
- Optional AI for harder questions, using your own provider or a local model

<p>
  <img src="docs/images/popup.png" width="32%" alt="Vita popup with a matched resume and cover letter">
  <img src="docs/images/settings.png" width="60%" alt="Vita settings page">
</p>

## Install

1. Run `git clone https://github.com/YawningAPI/vita-autofill.git`
2. Open `chrome://extensions` and turn on **Developer mode**
3. Click **Load unpacked** and choose the `vita-autofill` folder

Add your details under **Profile & Answers**, open an application form, then press Start in the popup.

## Privacy

Your data stays in Chrome's extension storage, apart from what goes into the forms you fill and to the AI provider you choose. Anonymous usage stats are on by default and can be turned off in Settings. [Full policy](PRIVACY.md).

## License

[AGPL-3.0](LICENSE). A modified version of AutoApplyMax, changed since September 2026. See the [changelog](CHANGELOG.md) and [contributing guide](CONTRIBUTING.md).
