#!/bin/bash
# Downloads current Linux builds of popular Electron apps into /tmp/apps/<name>/ (unpacked), for measurements.
set -u
D=/tmp/apps; mkdir -p $D/dl
get() { # name url kind(tgz|txz|zip|deb)
  local n=$1 u=$2 k=$3 f=$D/dl/$1.$3
  [ -d "$D/$n" ] && return
  curl -sfL --retry 2 -o "$f" "$u" || { echo "$n: download failed"; return; }
  mkdir -p "$D/$n"
  case $k in
    tgz) tar xzf "$f" -C "$D/$n" ;;
    txz) tar xJf "$f" -C "$D/$n" ;;
    zip) unzip -q -o "$f" -d "$D/$n" ;;
    deb) dpkg-deb -x "$f" "$D/$n" ;;
  esac
  rm -f "$f"; echo "$n: ok"
}
asset() { gh api "repos/$1/releases?per_page=20" -q "[.[] | select(.prerelease|not) | select(.tag_name|test(\"$2\")) | .assets[] | select(.name|test(\"$3\")) | .browser_download_url][0]" 2>/dev/null; }
# The newest version's file (an apt index lists several versions, not sorted).
deburl() { local base=$1 pkgs=$2 pkg=$3; curl -sfL "$pkgs" | awk -v p="$pkg" '$1=="Package:"{c=($2==p)} c&&$1=="Version:"{v=$2} c&&$1=="Filename:"{print v" "$2}' | sort -V | tail -1 | cut -d" " -f2 | sed "s#^#$base/#"; }
get mattermost "$(asset mattermost/desktop . 'linux-x64\\.tar\\.gz$')" tgz
get logseq "$(asset logseq/logseq . 'linux-(x64|x86_64)-.*\\.zip$')" zip
get insomnia "$(asset Kong/insomnia core 'Insomnia\\.Core-.*\\.tar\\.gz$')" tgz
get bitwarden "$(asset bitwarden/clients '^desktop-v' 'amd64\\.deb$')" deb
get vscode "https://update.code.visualstudio.com/latest/linux-x64/stable" tgz
get postman "https://dl.pstmn.io/download/latest/linux_64" tgz
get gitkraken "https://release.gitkraken.com/linux/gitkraken-amd64.tar.gz" tgz
get signal "$(deburl https://updates.signal.org/desktop/apt https://updates.signal.org/desktop/apt/dists/xenial/main/binary-amd64/Packages signal-desktop)" deb
get element "$(deburl https://packages.element.io/debian https://packages.element.io/debian/dists/default/main/binary-amd64/Packages element-desktop)" deb
get beekeeper "$(asset beekeeper-studio/beekeeper-studio . 'amd64\\.deb$')" deb
get zettlr "$(asset Zettlr/Zettlr . 'amd64\\.deb$')" deb
get tabby "$(asset Eugeny/tabby . 'linux-x64\\.tar\\.gz$')" tgz
get hyper "$(asset vercel/hyper . 'amd64\\.deb$')" deb
get ferdium "$(asset ferdium/ferdium-app . 'amd64\\.deb$')" deb
get superproductivity "$(asset johannesjo/super-productivity . 'amd64\\.deb$')" deb
get rocketchat "$(asset RocketChat/Rocket.Chat.Electron . 'amd64\\.deb$')" deb
get compass "$(asset mongodb-js/compass '^v[0-9]' 'amd64\\.deb$')" deb
echo done
