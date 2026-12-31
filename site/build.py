"""Inlines the two zerolang wasm modules, the demos and the icon into public/index.html."""
import base64, pathlib
root = pathlib.Path(__file__).parent
b64 = lambda n: base64.b64encode((root / "src/wasm" / n).read_bytes()).decode()
html = (root / "src/index.html").read_text()
html = html.replace("@DEMOCSS@", (root / "src/demo.css").read_text()).replace("@SCENEJS@", (root / "src/scenes.js").read_text()).replace("@DEMOJS@", (root / "src/demo.js").read_text())
html = html.replace("@NOISE@", b64("noise_grad_2d.wasm")).replace("@SPRING@", b64("spring_damper_crit_f32.wasm"))
for name, kind in (("favicon.svg", "svg+xml"),):
    data = base64.b64encode((root / "src" / name).read_bytes()).decode()
    html = html.replace(f'"{name}"', f'"data:image/{kind};base64,{data}"')
(root / "public").mkdir(exist_ok=True)
(root / "public/index.html").write_text(html)
