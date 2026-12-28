#!/usr/bin/env python3
"""Checks a signed macOS app without macOS.

For every program and library: a code signature exists, its hash covers each page of the file, and it seals the
Info.plist and the resource list next to it. For every bundle: each listed resource has the listed hash, nothing
unlisted lies around, and app.asar matches the hash Electron compares it with at start.
This is what the kernel and Electron check on launch. It says nothing about who signed.
"""
import hashlib, json, os, plistlib, re, struct, sys

app = sys.argv[1]
problems, programs, bundles = [], 0, 0


def slices(data):
    magic = struct.unpack('>I', data[:4])[0]
    if magic == 0xCAFEBABE and struct.unpack('>I', data[4:8])[0] < 20:
        for i in range(struct.unpack('>I', data[4:8])[0]):
            _, _, offset, size, _ = struct.unpack('>5I', data[8 + i * 20:28 + i * 20])
            yield data[offset:offset + size]
    elif magic == 0xCFFAEDFE:
        yield data


def signature(macho):
    count = struct.unpack('<I', macho[16:20])[0]
    at = 32
    for _ in range(count):
        command, size = struct.unpack('<2I', macho[at:at + 8])
        if command == 0x1D:  # LC_CODE_SIGNATURE
            offset, length = struct.unpack('<2I', macho[at + 8:at + 16])
            return macho[offset:offset + length]
        at += size


def blobs(sig):
    _, _, count = struct.unpack('>3I', sig[:12])
    for i in range(count):
        slot, offset = struct.unpack('>2I', sig[12 + i * 8:20 + i * 8])
        yield slot, sig[offset:offset + struct.unpack('>I', sig[offset + 4:offset + 8])[0]]


def check_program(path, contents):
    """contents is the bundle folder with Info.plist and _CodeSignature when this is a bundle's main program."""
    global programs
    data = open(path, 'rb').read()
    for macho in slices(data):
        programs += 1
        sig = signature(macho)
        if not sig:
            problems.append(f'{path}: not signed')
            continue
        parts = dict(blobs(sig))
        # 0 is the code directory, 0x1000 and up are the same thing with another hash
        directories = [blob for slot, blob in parts.items() if slot == 0 or 0x1000 <= slot < 0x1010]
        if not directories:
            problems.append(f'{path}: no code directory')
        for cd in directories:
            _, _, _, _, hashes, _, special, pages, limit = struct.unpack('>9I', cd[:36])
            hash_size, hash_type, _, page_bits = struct.unpack('4B', cd[36:40])
            digest = {1: hashlib.sha1, 2: hashlib.sha256}[hash_type]
            slot_hash = lambda n: cd[hashes + n * hash_size:hashes + (n + 1) * hash_size]
            page = 1 << page_bits
            for n in range(pages):
                if digest(macho[n * page:min((n + 1) * page, limit)]).digest() != slot_hash(n):
                    problems.append(f'{path}: page {n} changed after signing')
                    break
            sealed = {5: parts.get(5), 7: parts.get(7)}  # entitlements
            if contents:
                for n, names in {1: ['Info.plist', 'Resources/Info.plist'], 3: ['_CodeSignature/CodeResources']}.items():
                    for name in names:
                        if os.path.exists(os.path.join(contents, name)):
                            sealed[n] = open(os.path.join(contents, name), 'rb').read()
            for n, blob in sealed.items():
                if blob and (n > special or digest(blob).digest() != slot_hash(-n)):
                    problems.append(f'{path}: sealed part {n} does not match')


def check_resources(contents, main):
    global bundles
    bundles += 1
    listing = plistlib.load(open(os.path.join(contents, '_CodeSignature/CodeResources'), 'rb'))
    listed = listing['files2']
    for name, seal in listed.items():
        path = os.path.join(contents, name)
        if isinstance(seal, dict) and 'symlink' in seal:
            if not os.path.islink(path) or os.readlink(path) != seal['symlink']:
                problems.append(f'{path}: symbolic link changed')
        elif isinstance(seal, dict) and 'cdhash' in seal:
            if not os.path.exists(path):
                problems.append(f'{path}: missing')
        elif not os.path.isfile(path):
            if not (isinstance(seal, dict) and seal.get('optional')):
                problems.append(f'{path}: missing')
        elif hashlib.sha256(open(path, 'rb').read()).digest() != seal['hash2']:
            problems.append(f'{path}: changed after signing')
    nested = tuple(os.path.join(contents, n) + os.sep for n, s in listed.items() if isinstance(s, dict) and 'cdhash' in s)
    for folder, _, files in os.walk(contents):
        for file in files:
            path = os.path.join(folder, file)
            name = os.path.relpath(path, contents)
            if name in listed or path == main or path.startswith(nested) or name.startswith('_CodeSignature/') \
                    or name in ('Info.plist', 'PkgInfo') or name.endswith(('.DS_Store', '/locversion.plist')):
                continue
            problems.append(f'{path}: not covered by the signature')


mains = {}
for folder, dirs, files in os.walk(app):
    if '_CodeSignature' in dirs:
        info = next(p for p in ('Info.plist', 'Resources/Info.plist') if os.path.exists(os.path.join(folder, p)))
        name = plistlib.load(open(os.path.join(folder, info), 'rb'))['CFBundleExecutable']
        main = os.path.join(folder, 'MacOS', name) if os.path.isdir(os.path.join(folder, 'MacOS')) else os.path.join(folder, name)
        mains[main] = folder
        check_resources(folder, main)
for folder, _, files in os.walk(app):
    for file in files:
        path = os.path.join(folder, file)
        if not os.path.islink(path) and open(path, 'rb').read(4) in (b'\xcf\xfa\xed\xfe', b'\xca\xfe\xba\xbe'):
            check_program(path, mains.get(path))

contents = os.path.join(app, 'Contents')
info = plistlib.load(open(os.path.join(contents, 'Info.plist'), 'rb'))
for name, wanted in info.get('ElectronAsarIntegrity', {}).items():
    with open(os.path.join(contents, name), 'rb') as asar:
        size = struct.unpack('<4I', asar.read(16))[3]
        header = asar.read(size)
    json.loads(header)
    if hashlib.sha256(header).hexdigest() != wanted['hash']:
        problems.append(f'{name}: does not match ElectronAsarIntegrity')
if not info.get('ElectronAsarIntegrity'):
    problems.append('Info.plist has no ElectronAsarIntegrity')
if os.path.join(contents, 'MacOS', info['CFBundleExecutable']) not in mains:
    problems.append('the app itself is not signed')

print('\n'.join(problems) or f'signature fits: {programs} programs in {bundles} bundles')
sys.exit(bool(problems))
