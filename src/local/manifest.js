// Everything the local engine downloads, pinned. Sizes and hashes were checked against real downloads.
//
// Engine:  stable-diffusion.cpp, MIT, https://github.com/leejet/stable-diffusion.cpp
// Model:   Z-Image-Turbo by Tongyi-MAI, Apache 2.0 (GGUF conversion by the engine's author, Apache 2.0)
// Encoder: Qwen3-4B by Qwen, Apache 2.0
// VAE:     the FLUX.1 schnell autoencoder, Apache 2.0, from an ungated Apache 2.0 repackage

export const MODEL = { id: 'z-image-turbo', name: 'Z-Image Turbo' };

const hf = (repo, revision, path) => `https://huggingface.co/${repo}/resolve/${revision}/${path}`;
const gh = (tag, file) => `https://github.com/leejet/stable-diffusion.cpp/releases/download/${tag}/${file}`;

export const WEIGHTS = {
  diffusion: {
    file: 'z_image_turbo-Q4_K.gguf',
    label: 'Picture model',
    url: hf('leejet/Z-Image-Turbo-GGUF', 'c61c0e422dc8b541b7548cf33a4ef8302b0f8085', 'z_image_turbo-Q4_K.gguf'),
    size: 3864250304,
    sha256: '14b375ab4f226bc5378f68f37e899ef3c2242b8541e61e2bc1aff40976086fbd',
  },
  encoder: {
    file: 'Qwen3-4B-Q4_K_M.gguf',
    label: 'Language model',
    url: hf('Qwen/Qwen3-4B-GGUF', 'bc640142c66e1fdd12af0bd68f40445458f3869b', 'Qwen3-4B-Q4_K_M.gguf'),
    size: 2497280256,
    sha256: '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5',
  },
  vae: {
    file: 'ae.safetensors',
    label: 'Image decoder',
    url: hf('Comfy-Org/z_image_turbo', '6fc90a3b1b653e935a0d175e260736de25b84df5', 'split_files/vae/ae.safetensors'),
    size: 335304388,
    sha256: 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38',
  },
};

const NEW = 'master-1352-400a530';
const OLD = 'master-772-ead6bf5'; // the last release built for macOS 15

// tileUnit: --vae-tile-size counts image pixels in the new release and latent cells (8 pixels) in the old one.
const engine = (id, tag, file, size, sha256, extra) =>
  ({ id: `${tag}-${id}`, file, label: 'Engine', url: gh(tag, file), size, sha256, tileUnit: 1, ...extra });

/** Best first. A `gpu` build also links the graphics driver, so it cannot start on a machine that has none. */
export const ENGINES = {
  'win32-x64': [
    engine('vulkan', NEW, 'sd-master-400a530-bin-win-vulkan-x64.zip', 23999917,
      '8deed846e8ca3d3aff009f64bbde37b23719b9484e8fd091382640bfecce694a', { gpu: true }),
    engine('cpu', NEW, 'sd-master-400a530-bin-win-cpu-x64.zip', 21088491,
      '3e33a8c40f7527dcf2a9e0942f44df200529badc1ba7e747c3bc023dcd7e4be0', { gpu: false }),
  ],
  'linux-x64': [
    engine('vulkan', NEW, 'sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip', 40653433,
      '62a5d3f3913ec80cda499c2d2bd52e6d2e49eff6aa021dfbb2a5aa2bb8193d61', { gpu: true }),
    engine('cpu', NEW, 'sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64.zip', 35499266,
      'd4ea6a1a1e3d98ae55efb136ea62c1e86406547896766fc14dd75cc75e9393dd', { gpu: false }),
  ],
  'darwin-arm64-26': [
    engine('metal', NEW, 'sd-master-400a530-bin-Darwin-macOS-26.7.3-arm64.zip', 49982121,
      '102e391f5a3cebfba1c31aa78d00bf3f26a6f5fcb013e5100797234af396a904', { gpu: true }),
  ],
  'darwin-arm64-15': [
    engine('metal', OLD, 'sd-master-ead6bf5-bin-Darwin-macOS-15.7.7-arm64.zip', 49004975,
      'f92703d15a07138c8cc3877dd580cecaf253d8f96f2e06acbd0b534464507cad', { gpu: true, tileUnit: 8, args: ['--diffusion-fa', '--params-backend', 'disk'] }),
  ],
};
