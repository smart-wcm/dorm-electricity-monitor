"""Build the x64 WebView2 helper from a pinned Microsoft NuGet package."""
import hashlib
from pathlib import Path
import os
import subprocess
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent
VERSION = "1.0.4443.33"
DIGEST = "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b"


def build():
    out = ROOT / "build" / "school-window"
    out.mkdir(parents=True, exist_ok=True)
    package = out.parent / "webview2.zip"
    if not package.is_file():
        url = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{VERSION}/microsoft.web.webview2.{VERSION}.nupkg"
        urllib.request.urlretrieve(url, package)
    if hashlib.sha256(package.read_bytes()).hexdigest() != DIGEST:
        raise RuntimeError("WebView2 package checksum mismatch")
    dlls = ["Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll"]
    with zipfile.ZipFile(package) as archive:
        for name in ["LICENSE.txt", "build/native/x64/WebView2Loader.dll"] + ["lib/net462/" + d for d in dlls]:
            (out / Path(name).name).write_bytes(archive.read(name))
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    subprocess.run([str(compiler), "/nologo", "/target:exe", "/platform:x64",
                    *["/reference:" + d for d in dlls], str(ROOT / "SchoolWindow.cs")], cwd=out, check=True)
    return out


if __name__ == "__main__":
    build()
