Option Explicit

Dim shell, fileSystem, scriptDirectory, wrapper, port, command
Set shell = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")
scriptDirectory = fileSystem.GetParentFolderName(WScript.ScriptFullName)
wrapper = fileSystem.BuildPath(scriptDirectory, "run-date-fix-server.ps1")
port = "8080"
If WScript.Arguments.Count > 0 Then port = WScript.Arguments(0)
command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & wrapper & """ -Port " & port
shell.Run command, 0, False
