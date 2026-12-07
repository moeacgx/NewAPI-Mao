/// <reference types="@rsbuild/core/types" />

declare module '*.css'

declare module '*.svg' {
  const src: string
  export default src
}
