import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.dirname(fileURLToPath(import.meta.url))

function copyLandingPage() {
  return {
    name: 'copy-landing-page',
    async closeBundle() {
      await copyFile(
        path.join(projectRoot, 'landing.html'),
        path.join(projectRoot, 'dist', 'landing.html'),
      )
    },
  }
}

export default {
  plugins: [copyLandingPage()],
  root: 'src/', // Sources files (typically where index.html is)
  publicDir: '../public/', // Path from "root" to static assets (files that are served as they are)
  server:
    {
      host: true, // Open to local network and display URL
    },
  build:
    {
      outDir: '../dist', // Output in the dist/ folder
      emptyOutDir: true, // Empty the folder first
      sourcemap: true, // Add sourcemap
    },
  // resolve:
  // {
  //     alias:
  //     {
  //         'three/examples/jsm': 'three/examples/jsm',
  //         'three/addons': 'three/examples/jsm',
  //         'three/tsl': 'three/webgpu',
  //         'three': 'three/webgpu',
  //     }
  // }
}
