# Installing

The packages are not signed with a paid Apple or Microsoft certificate unless whoever built them added one. Your system will therefore warn you the first time. That warning means that it does not know who made the app. Only go past it if you trust the place you got the file from.

## Windows

Use `win-x64.exe` on most computers and `win-arm64.exe` on ones with a Snapdragon or other Arm processor. The installer does not ask for an administrator. It installs for your user only.

1. Open the installer. Your browser may first ask if you want to keep the file.
2. If you see "Windows protected your PC", click **More info**, then **Run anyway**.

Some Windows 11 computers have Smart App Control turned on. It blocks unsigned apps completely, and there is no exception for a single app. You can wait for a signed build, or turn it off in Windows Security, under App & browser control. That lowers protection for everything on the computer. Recent versions of Windows let you turn it back on there, and older ones needed a reinstall for that. On a work computer, your organization may block unsigned apps as well.

## macOS

Use `mac-arm64` for Apple silicon (M1 and later) and `mac-x64` for Intel.

1. Open the zip or disk image and drag Promptshop to your Applications folder.
2. Open it. macOS says that it could not verify the app. Click **Done**, not Move to Trash.
3. Open **System Settings**, then **Privacy & Security**. Scroll down to the message about Promptshop and click **Open Anyway**.
4. Confirm, and enter your password if you are asked.

You do this once for each version you download yourself. Holding Control and choosing Open no longer gets past this warning on macOS 15 and later. macOS may also ask if the app can use its keychain entry. That is where the key that protects your API keys is kept.

## Linux

- **Debian, Ubuntu and relatives:** `sudo apt install ./Promptshop-*-amd64.deb`, or the `arm64` one.
- **Others:** make the AppImage executable with `chmod +x` and run it. It does not need FUSE 2. Where the system does not allow apps to create sandboxes, as in Ubuntu 24.04 and later, the AppImage runs without Chromium's sandbox. The deb package does not have this problem.

## Updating

From version 2.1.0 on, the app shows an **Update** button when there is a new release. It checks every download against the checksum that GitHub lists for the release before it installs anything.

- **Windows:** the installer runs without a window and starts the app again.
- **macOS:** the app replaces itself, so keep it in your Applications folder. It cannot do that while it runs from the disk image or from Downloads, and then the button opens the download page instead. macOS may ask once more if the app can use its keychain entry.
- **Debian and Ubuntu:** your system asks for your password, because the package is installed for the whole computer.
- **AppImage:** the file is replaced where it is and keeps its name, even if that name holds an older version number.

If the app cannot replace itself, it says so and links to the download.

## Setting the background

The app sets the picture on every monitor.

- **macOS** changes only the desktop space you are looking at, unless you chose to show the wallpaper on all spaces.
- **Linux** works with GNOME, Unity, Budgie, Pantheon, Cinnamon, MATE, KDE Plasma, XFCE, LXQt and LXDE. On sway, Hyprland and similar it uses sway itself, swww (now called awww), hyprpaper or swaybg, and on plain X11 window managers it uses feh. Those window managers forget the picture when you log out, unless you add it to your own configuration.
- **Anywhere else**, use Save and set the picture by hand.

## Uninstalling

Remove the app the way you remove any other. Your settings, saved keys and past backgrounds stay in the app's data folder until you delete it:

- Windows: `%APPDATA%\Promptshop`
- macOS: `~/Library/Application Support/Promptshop`
- Linux: `~/.config/Promptshop`

If you used the app when it was called Background Generator, your pictures and keys stay in the folder of that name and Promptshop uses it. On a Mac, saved keys are tied to the old name, so connect your services again.
