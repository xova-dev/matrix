import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, stat, unlink } from 'node:fs/promises'
import nativePath from 'node:path'
import { pipeline } from 'node:stream/promises'
import { TarArchive, ZipArchive } from 'archiver'
import path from 'pathe'

/** Archives a directory as a zip or gzip-compressed tar file. */
export async function archiveDirectory(sourceDir: string, destination: string, format: 'zip' | 'tar.gz'): Promise<void> {
  let sourceStats
  try {
    sourceStats = await stat(sourceDir)
  }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR')
      throw new Error(`Archive source directory does not exist: ${sourceDir}`, { cause: error })
    throw error
  }
  if (!sourceStats.isDirectory())
    throw new Error(`Archive source must be a directory: ${sourceDir}`)

  // Containment is a filesystem decision: preserve drive, UNC and casing rules.
  const relativeDestination = nativePath.relative(nativePath.resolve(sourceDir), nativePath.resolve(destination))
  if (!relativeDestination || (!nativePath.isAbsolute(relativeDestination) && relativeDestination !== '..' && !relativeDestination.startsWith(`..${nativePath.sep}`)))
    throw new Error(`Archive destination must be outside source directory: ${destination}`)

  const destinationDirectory = path.dirname(destination)
  const temporaryDestination = path.join(destinationDirectory, `.${path.basename(destination)}.${randomUUID()}.tmp`)
  await mkdir(destinationDirectory, { recursive: true })

  let piping: Promise<void> | undefined
  try {
    const output = createWriteStream(temporaryDestination)
    const archive = format === 'zip'
      ? new ZipArchive()
      : new TarArchive({
          gzip: true,
          gzipOptions: { level: 9 },
        })
    piping = pipeline(archive, output)
    archive.directory(sourceDir, false)
    await archive.finalize()
    await piping
    await rename(temporaryDestination, destination)
  }
  catch (error) {
    await piping?.catch(() => undefined)
    await unlink(temporaryDestination).catch((cleanupError: unknown) => {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT')
        throw cleanupError
    })
    throw error
  }
}
