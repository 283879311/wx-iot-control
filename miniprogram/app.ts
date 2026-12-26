import { controller } from './core/controller'
App({
  onHide() { controller.stopScan() }
})
