![Vita: fills in the job application, you press submit](docs/images/banner.png)

# Vita

A Chrome extension that fills in job applications and learns from each one. It fills the page you are on, then stops. You check it and submit it yourself.

**Vita is in beta.** Check every field before you submit. Current version: see the [changelog](CHANGELOG.md).

![Vita beside an application form it has just filled](docs/images/autofill.png)

## How it learns

- **Employer questions:** Vita leaves pre-screening and other custom questions blank unless you've saved an answer. It never lets AI answer them. New ones are saved, so you can answer once and reuse it.
- **AI for other fields:** AI can fill details the built-in rules miss. If it isn't sure, it leaves the field blank and saves its suggestion for you to check.
- **Custom job pages:** on sites without built-in rules, AI works out the form. Vita remembers the fields it was confident about for your next visit.
- **Better question list:** AI can suggest questions to prepare for from your resume, and spots duplicates for you to confirm.

![New questions saved from job forms, one with an AI suggestion to check](docs/images/learning.png)

Greenhouse, Lever, Workday, Ashby and many other sites have built-in rules. Vita also picks the matching resume and cover letter from your folders. AI is optional and uses your own provider or a local model.

## Install

1. Run `git clone https://github.com/YawningAPI/vita-autofill.git`
2. Open `chrome://extensions` and turn on **Developer mode**
3. Click **Load unpacked** and choose the `vita-autofill` folder

Add your details under **Profile & Answers**, open an application form, then press Start in the popup.

## Privacy

Your data stays in Chrome's extension storage, apart from what goes into the forms you fill and to the AI provider you choose. Anonymous usage stats are on by default and can be turned off in Settings. [Full policy](PRIVACY.md).

## License

[AGPL-3.0](LICENSE). A modified version of AutoApplyMax, changed since September 2026. See the [contributing guide](CONTRIBUTING.md).
