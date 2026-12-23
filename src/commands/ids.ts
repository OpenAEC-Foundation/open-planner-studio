export const COMMAND_IDS = [
  'ai.autoBackup', 'ai.backup', 'ai.openBackupFolder', 'ai.pause', 'ai.port', 'ai.readOnly', 'ai.regenerateToken', 'ai.server',
  'assignment.edit',
  'baseline.activate', 'baseline.compare', 'baseline.delete', 'baseline.list', 'baseline.rename', 'baseline.save',
  'calendar.list', 'calendar.update',
  'dependency.add', 'dependency.chain', 'dependency.delete', 'dependency.pick', 'dependency.update',
  'document.close', 'document.duplicate', 'document.inspect', 'document.list', 'document.switch',
  'edit.copy', 'edit.deselect', 'edit.paste', 'edit.redo', 'edit.select', 'edit.selectAll', 'edit.undo',
  'externalLink.findDependents', 'externalLink.refresh',
  'file.autoSave', 'file.autoSaveByDefault', 'file.export', 'file.exportAs', 'file.new', 'file.open', 'file.openRecent', 'file.save', 'file.saveAs',
  'guide.get',
  'layout.apply', 'layout.delete', 'layout.duplicate', 'layout.list',
  'project.get', 'project.move', 'project.renumberWbs', 'project.update', 'project.wbsAutoNumber',
  'report.pdf',
  'resource.assign', 'resource.clearLeveling', 'resource.edit', 'resource.histogram', 'resource.level', 'resource.list',
  'schedule.analyzeDelay', 'schedule.calculate', 'schedule.criticalPath',
  'task.add', 'task.delete', 'task.dissolve', 'task.get', 'task.indent', 'task.insert', 'task.list', 'task.move', 'task.outdent', 'task.removeInterruption', 'task.reorder', 'task.setCalendar', 'task.setDurationUnit', 'task.setInterruptions', 'task.setMilestone', 'task.setPriority', 'task.setProgress', 'task.setScheduling', 'task.update',
  'template.delete', 'template.insert', 'template.save',
  'view.barColors', 'view.clearFilter', 'view.collapse', 'view.compactRibbon', 'view.compareBaseline', 'view.dialog', 'view.expand', 'view.goToToday', 'view.group', 'view.histogramResource', 'view.mode', 'view.overlay', 'view.panel', 'view.sort', 'view.tab', 'view.timeScale', 'view.trace', 'view.zoom',
  'window.close', 'window.maximize', 'window.minimize',
  'xer.inspect',
] as const;

export type CommandId = typeof COMMAND_IDS[number];
