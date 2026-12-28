# The background remover model

`isnet-w8.onnx` (46 MB) is not in git. Without it the app builds and works, only "Remove background" says that a file is missing.

It is IS-Net "general use" from [DIS](https://github.com/xuebinqin/DIS) (Apache-2.0), as published by [rembg](https://github.com/danielgatis/rembg). The only change: its weights are stored in 8 bits. To make it:

```sh
curl -LO https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx
python -m pip install onnx numpy
python make_small.py isnet-general-use.onnx isnet-w8.onnx
```

SHA-256 of the original: `60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a`
