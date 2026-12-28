# Development

## Running from source

You need Node.js 22 or later.

```sh
npm install
npm start
npm test
```

On Linux without a display, use `xvfb-run -a npm test`. [architecture.md](architecture.md) describes how the parts fit together.

## Building the packages

`npm run dist` builds for the system you are on and writes to `dist/`.

**All systems at once, on GitHub.** The workflow in `.github/workflows/release.yml` builds on Windows, macOS and Linux machines. Publish a release whose new tag matches the version in `package.json`, such as `v0.1.0`, and the files are added to it when they are built. You can also start it by hand from the Actions tab. Copies that are already installed offer the release as an update once its files are there. They ignore drafts and prereleases, and find their file by the end of its name, such as `-win-x64.exe`, so keep those endings. `.github/workflows/update-check.yml` tries a real update on each system. To sign the packages, add the secrets listed at the top of that file.

**All systems at once, on one Linux computer.** This is for x64 Ubuntu or Debian.

```sh
sudo dpkg --add-architecture i386 && sudo apt-get update
sudo apt-get install wine wine32:i386 xvfb zip unzip
build/package-from-linux.sh ../dist-out            # or add: linux, win, mac
```

The macOS apps come out as zip files with an ad hoc signature, because disk images can only be made on a Mac. The script also checks the contents and security switches of every package.

`build/make-icons.sh` makes all icon files again after a change to `build/icon.svg` or `build/icon-small.svg`.
