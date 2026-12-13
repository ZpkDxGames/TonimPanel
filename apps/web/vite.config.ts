import {defineConfig} from 'vite'
import tailwind from '@tailwindcss/vite'
export default defineConfig({plugins:[tailwind()],build:{assetsInlineLimit:0,outDir:'../daemon/internal/webui/dist',emptyOutDir:true}})
