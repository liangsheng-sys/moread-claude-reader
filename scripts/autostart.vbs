' Startup-folder entry (scripts/shortcuts.mjs setStartup): run "node scripts\autostart.mjs" with a hidden window,
' so the reader server starts silently at logon. Pass /open to also open the reader in the browser.
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
args = ""
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "/open" Then args = " --open"
End If
CreateObject("WScript.Shell").Run "node """ & dir & "\autostart.mjs""" & args, 0, False
