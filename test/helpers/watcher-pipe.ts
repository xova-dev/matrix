import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect } from 'node:net'

export async function assertWatcherPipeReleased(address: string): Promise<void> {
  const socket = connect(address)
  try {
    await assert.rejects(once(socket, 'connect'), { code: 'ENOENT' })
  }
  finally {
    socket.destroy()
  }
}
