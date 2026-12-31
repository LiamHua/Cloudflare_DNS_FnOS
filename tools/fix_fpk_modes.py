"""Restore Unix permissions in an unsigned .fpk built on Windows.

fnpack on Windows stores every file as 0666, so lifecycle scripts are not executable and
the app's code is writable by any local user. File contents are left alone; only modes
and the app.tgz checksum in the manifest change. Not for signed packages.

Usage: python tools/fix_fpk_modes.py com-liamhua-cfdns.fpk
"""
import hashlib, io, re, sys, tarfile


def rewrite(data, change=lambda name, body: body):
    out = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as src, \
         tarfile.open(fileobj=out, mode="w:gz", format=tarfile.USTAR_FORMAT) as dst:
        for m in src.getmembers():
            if m.isdir():
                m.mode = 0o755
                dst.addfile(m)
            elif m.isfile():
                body = change(m.name, src.extractfile(m).read())
                m.size, m.mode = len(body), 0o755 if m.name.startswith("cmd/") else 0o644
                dst.addfile(m, io.BytesIO(body))
            else:
                sys.exit(f"unexpected entry: {m.name}")
    return out.getvalue()


path = sys.argv[1]
original = open(path, "rb").read()
with tarfile.open(fileobj=io.BytesIO(original), mode="r:gz") as t:
    if any(n.startswith("META-INF") for n in t.getnames()):
        sys.exit("signed package: changing it would break the signature")
    app, manifest = t.extractfile("app.tgz").read(), t.extractfile("manifest").read()
if hashlib.md5(app).hexdigest().encode() not in manifest:
    sys.exit("manifest checksum is not the MD5 of app.tgz; package format changed")

new_app = rewrite(app)
new_sum = hashlib.md5(new_app).hexdigest().encode()


def change(name, body):
    if name == "app.tgz":
        return new_app
    if name == "manifest":
        body, n = re.subn(rb"(?m)^(checksum\s*=\s*)[0-9a-f]{32}", rb"\g<1>" + new_sum, body)
        if n != 1:
            sys.exit("checksum line not found")
    return body


fixed = rewrite(original, change)
open(path, "wb").write(fixed)
print(f"{path}: permissions fixed, checksum {new_sum.decode()}")
