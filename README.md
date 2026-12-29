<div align="center">

<img src="build/icons/128x128.png" width="88" alt="">

# Promptshop

**Describe a place. Get a photorealistic desktop background.**

[![Latest release](https://img.shields.io/github/v/release/hunterrholderfield/background-generator?label=release&color=F5B32F)](https://github.com/hunterrholderfield/background-generator/releases/latest)
![Windows, macOS and Linux](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-12262B)

[Download](#download) · [Get started](#get-started) · [Models](#supported-models) · [Help](#if-something-goes-wrong)

<img src="docs/images/app-result.jpg" width="900" alt="The app showing a finished background: a white stone cottage on a wet moorland road under a stormy sky, with a Set as background button">

</div>

Promptshop is a desktop app that opens on a prompt. Connect the AI model you want to use, type what you would like to see, and set the result as your background with one click. Every picture is fitted to the exact size of your screen.

## Made from a prompt

| | |
|:---:|:---:|
| <img src="docs/images/sample-skye.jpg" width="430" alt="A white cottage behind a dry stone wall on Skye, with low sun breaking through rain clouds"> | <img src="docs/images/sample-night-market.jpg" width="430" alt="A cook at a night market stall under bare bulbs, with steam rising from a griddle"> |
| A croft on Skye after rain | A night market just after rain |

Both were made with Z-Image-Turbo, the free model that the app can run on your own computer. The night market is a small test picture.

## Download

| System | File |
|---|---|
| **Windows** 10 or 11 | [Installer for most PCs](https://github.com/hunterrholderfield/background-generator/releases/download/v2.1.0/Promptshop-2.1.0-win-x64.exe) · [Installer for Arm PCs](https://github.com/hunterrholderfield/background-generator/releases/download/v2.1.0/Promptshop-2.1.0-win-arm64.exe) |
| **macOS** 13 or later | [Apple silicon (M1 and later)](https://github.com/hunterrholderfield/background-generator/releases/download/v2.1.0/Promptshop-2.1.0-mac-arm64.dmg) · [Intel](https://github.com/hunterrholderfield/background-generator/releases/download/v2.1.0/Promptshop-2.1.0-mac-x64.dmg) |
| **Linux** | [Debian and Ubuntu (.deb)](https://github.com/hunterrholderfield/background-generator/releases/download/v2.1.0/Promptshop-2.1.0-linux-amd64.deb) · [Other systems (AppImage)](https://github.com/hunterrholderfield/background-generator/releases/download/v2.1.0/Promptshop-2.1.0-linux-x86_64.AppImage) |

Every file, with checksums, is on the [releases page](https://github.com/hunterrholderfield/background-generator/releases/latest).

> [!NOTE]
> The app is not signed with a paid developer certificate yet, so your system warns you the first time you open it.
> **Windows:** click **More info**, then **Run anyway**.
> **macOS:** click **Done**, then go to **System Settings**, **Privacy & Security**, and click **Open Anyway**.
> The [installation guide](docs/installing.md) has the full steps.

## Get started

### 1. Connect a model

The app asks for this the first time you open it. You need one service that **makes pictures**. The simplest choices are:

- **One key for everything:** OpenAI or Google Gemini. The app links to the page where you create a key. The service bills you for each picture.
- **Free:** choose **This computer**. It is a one-time download of about 7 GB. A good graphics card or an Apple silicon Mac is recommended, because it is very slow without one.

<img src="docs/images/app-connect.png" width="720" alt="The connect screen, listing ChatGPT, Claude, OpenAI, Google Gemini, OpenRouter, xAI Grok, Black Forest Labs, fal, your own server and this computer">

### 2. Describe a place

Type what you want to see, choose **Photo** or **3D render**, and click **Create**. Small, concrete details help: the time of day, the weather, what the light falls on.

The two menus below your description show which models are in use. **Makes the picture** and **Writes the scene** switch at once when you pick another. Click **Manage connections** to connect another service, change a key or disconnect one.

<img src="docs/images/app-prompt.png" width="720" alt="The prompt screen with a description typed in, the Photo and 3D render choices, a menu for each model, and a round Create button">

While a picture is being made, the window shows one long day that loops: birds over the hills, a man fishing below the mountains, a campfire, a night train, a sailing boat and hot air balloons. Each new picture starts at the next place. During an edit, your picture stays in view and a line moves along the strip below it. If your system is set to reduce motion, the places stand still and only the light changes.

<img src="docs/images/app-making.jpg" width="720" alt="The app while it makes a picture: a man fishing from a jetty at dusk, with the status, a timer and a Cancel button below">

### 3. Edit it

Click **Edit picture** and say what should change, such as *make it night* or *take out the fence*. The app sends the picture you are looking at along with your words, so the rest of the scene stays. Use **See before** and **See after** to compare, and edit again as often as you like. The original is always kept.

<img src="docs/images/app-edit.jpg" width="720" alt="A finished picture of a cottage with a strip below it that asks what should change">

### 4. Set it as your background

Click **Set as background**, or **Save** to keep the picture as a file. Earlier pictures stay under **Previous backgrounds**.

## Updates

When a new version is out, an **Update** button appears at the top of the window. Click it once: the app downloads the new version, installs it and starts again. Your pictures, keys and connections stay. If a picture is being made, the app waits until you click **Restart to update**.

The button is there from version 2.1.0 on. If you have an older version, [download](#download) the new one once by hand.

## Supported models

A picture takes up to two steps. A chat model can first turn your words into a detailed scene, which is optional. An image model then makes the picture, which is required. The same image model makes your edits, and each edit is billed like a new picture.

| Service | Writes the scene | Makes the picture | How you connect |
|---|:---:|:---:|---|
| OpenAI | ✓ | ✓ | API key |
| Google Gemini | ✓ | ✓ | API key |
| OpenRouter | ✓ | ✓ | API key |
| xAI Grok | ✓ | ✓ | API key |
| Black Forest Labs (FLUX) | | ✓ | API key |
| fal | | ✓ | API key |
| This computer | | ✓ | Free download |
| Your own OpenAI-compatible server | ✓ | ✓ | Address |
| ChatGPT plan | ✓ | | Sign in |
| Claude | ✓ | | API key |

Claude does not make images, and signing in with a ChatGPT plan only gives the app text. Pair either one with a service that makes pictures. API keys are billed by each service, separately from any monthly plan.

**This computer** needs 8 GB of memory and one of these: 64-bit Windows on an Intel or AMD processor, macOS 15 or later on Apple silicon, or a recent x64 Linux such as Ubuntu 24.04.

## Your keys and privacy

- Keys stay on your computer and are only sent to the service they belong to.
- Keys are encrypted with your system's own protection. If a Linux system has none, the app tells you.
- Your prompts go straight to the services you connect. With **This computer** and no chat model, they never leave your machine.
- The app asks GitHub for the latest version when it starts and every six hours. It sends nothing about you or your pictures.

## If something goes wrong

| Problem | What to do |
|---|---|
| Windows or macOS will not open the app | Follow the [installation guide](docs/installing.md). |
| You connected Claude or ChatGPT and it asks for another model | Those only write the scene. Connect a service that makes pictures too. |
| It says the model cannot change an existing picture | Some models on OpenRouter and on your own server only make new pictures. Choose another in the **Changed by** menu. |
| Edits on **This computer** also change other things | Its model repaints the scene from your picture instead of following an instruction. An online service keeps more of the original. |
| A key is refused | Check that the key is complete and that billing is turned on in your account with that service. |
| **This computer** is very slow | It needs a graphics card or an Apple silicon Mac to be quick. An online service is faster on other computers. |
| The background does not change on Linux | See [which desktops are supported](docs/installing.md#setting-the-background), or use **Save** and set it by hand. |

Still stuck? [Open an issue](https://github.com/hunterrholderfield/background-generator/issues) with your system and the message the app showed.

## Project status

The current version is 2.1.0. The app starts on Windows and macOS in automated checks. The full path from prompt to finished picture has been tested on Linux with a stand-in image service, and the free on-device model has been run on Linux. Reports from everyday Windows and Mac use, and from real service accounts, are very welcome.

## For developers

You need Node.js 22 or later.

```sh
git clone https://github.com/hunterrholderfield/background-generator.git
cd background-generator
npm install
npm start
```

Read [Development](docs/development.md) for tests and packaging, and [Architecture](docs/architecture.md) for how the parts fit together.

## Credits

The on-device option uses [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) (MIT), [Z-Image-Turbo](https://huggingface.co/leejet/Z-Image-Turbo-GGUF) and [Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B-GGUF) (both Apache 2.0). The typeface is National Park, under the [SIL Open Font License](src/ui/fonts/National-Park-OFL.txt).

## License

Promptshop is open source under the [MIT License](LICENSE). You can use, change and share it, including commercially.

Created by **ANOMALIZING**: [https://anomaliz.ing](https://anomaliz.ing)

If you reuse Promptshop or a substantial part of it, keep the copyright line and license text from the [LICENSE](LICENSE) file with your copy:

> Copyright (c) 2026 ANOMALIZING (https://anomaliz.ing)
