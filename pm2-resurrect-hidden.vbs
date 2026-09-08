' Auto-generated - starts Alpha scheduler at Windows logon (no window)
Set shell = CreateObject("WScript.Shell")
pm2 = shell.ExpandEnvironmentStrings("%AppData%") & "\npm\pm2.cmd"
config = "C:\Projects\Dispo-Report - Alpha\ecosystem.config.cjs"
shell.Run """" & pm2 & """ resurrect", 0, True
' Fallback in case the saved dump does not contain the Alpha app. Quoting the
' path once (not twice) matters here: the folder name contains spaces.
shell.Run """" & pm2 & """ start """ & config & """", 0, True
