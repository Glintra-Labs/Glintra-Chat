"""把前端资源以标准正斜杠条目名写入 APK。

为什么不用 aapt2 -A：Windows 上 aapt2 会把子目录分隔符写成反斜杠
（如 assets/web\\index.html），Android AssetManager 用 "web/index.html"
打不开，真机上表现为 404 / FileNotFoundException。

用法: python packAssets.py <apk> <source-dir> <zip-prefix>
"""
import os
import sys
import zipfile


def main() -> int:
    apk_path, source_dir, prefix = sys.argv[1], sys.argv[2], sys.argv[3]
    if not os.path.isdir(source_dir):
        print(f"source dir not found: {source_dir}")
        return 1
    written = 0
    with zipfile.ZipFile(apk_path, "a", zipfile.ZIP_DEFLATED) as archive:
        for dirpath, _dirnames, filenames in os.walk(source_dir):
            for name in filenames:
                full = os.path.join(dirpath, name)
                rel = os.path.relpath(full, source_dir).replace(os.sep, "/")
                entry = prefix + rel
                if "\\" in entry:
                    print(f"invalid entry name: {entry}")
                    return 1
                archive.write(full, entry)
                written += 1
    # 写入后立即校验：条目名必须是正斜杠，且 index.html 存在。
    with zipfile.ZipFile(apk_path) as archive:
        assets = [n for n in archive.namelist() if n.startswith("assets/")]
        bad = [n for n in assets if "\\" in n]
        if bad:
            print(f"ERROR: {len(bad)} asset entries contain backslashes, e.g. {bad[:3]}")
            return 1
        if "assets/web/index.html" not in assets:
            print("ERROR: assets/web/index.html missing")
            return 1
    print(f"packed {written} asset entries under {prefix} (verified canonical names)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
