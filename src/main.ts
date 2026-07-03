// Entry point. Wires the offscreen page-runtime iframe, the glasses bridge,
// and the phone control panel into the App state machine.

import { App } from './app'
import { Engine } from './engine'
import { Glasses } from './glasses'
import { Phone } from './phone'

const frame = document.getElementById('page') as HTMLIFrameElement | null
if (!frame) throw new Error('page runtime iframe (#page) not found')

const engine = new Engine(frame)
const glasses = new Glasses()
const phone = new Phone()
const app = new App(engine, glasses, phone)

void app.start()
