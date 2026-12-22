# Giving feedback

Goal: report an error or pass on an idea, optionally with a screenshot, directly from the app.

## When you need this

The schedule calculates something you do not understand, a button does not do what it should, or you miss something in the app. A good report helps the makers find the problem. That is why the app itself puts the version, the operating system and the language in your report. What you describe yourself decides whether they can do something with it: what you did, what went wrong and what you expected. The window asks for this step by step.

## Steps

1. Click the button *Give feedback* at the top of the window. That button is always in the title bar. Its text changes every ten minutes: *Give feedback*, *Report a bug* and *Add a new feature*. It is always the same button. The window *Send feedback* opens.
2. Choose the kind of report. *Something's not working* is for an error: something does not do what it should. *Idea* is for something you miss or want to be different. *Question or comment* is for the rest. *Something's not working* is selected by default.
3. Answer the questions. They belong to the kind you chose. With *Something's not working* these are *What did you do?*, *What went wrong?* and *What did you expect?* (optional). With *Idea* these are *What gets in your way?* and *How should it work?* With *Question or comment* there is one field: *Your question or comment*. You can only skip a question marked *Optional*. The empty field shows an example. If your answer is still short, you see a targeted tip next to the question, for example *Which screen were you in, and what was the last thing you did there?* You can also send with a tip showing, but the tip says what the makers would otherwise have to ask you. A check mark appears next to the question as soon as your answer is detailed enough. If a required answer is very short, the button *Send* stays grey. If you click the grey button, the cursor jumps to the question where something is still missing and the tip appears there. The app makes a title from your first sentence, for an error the one under *What went wrong?* If you choose another kind, you see the questions of that kind. If you go back, what you typed is there again. The app only sends the answers for the kind you have chosen.
4. If you want to show something, turn on *Attach screenshot*. The app then makes a picture of the app without this window. A moment later you see a small preview with three buttons next to it: *Annotate*, *Retake* and *Remove*.
5. *Annotate* opens an editor. In it you put arrows, rectangles, freehand lines and text on the picture. If you click somewhere else while typing, your text stays in place and you start a new one there. With *Cover* you draw a black area over something that must not go along, such as a name or an amount. That part is then really gone from the picture the app sends. You choose the color, take back your last action with *Undo* or start over with *Clear all*. Click *Done* to keep your changes, or *Cancel* (or Esc) to throw them away.
6. *Retake* makes a new screenshot and clears your annotations. *Remove* removes the screenshot and turns the checkbox off.
7. If you report an error, choose under *After which action did it go wrong?* the action after which it went wrong. The list shows your last edits in the schedule, newest first. If you do not know, leave *I don't know*. With *Do not send actions* the list is not sent. If you have not edited anything yet, the question is not there.
8. If you want a reply, fill in your *Email address*. That field is optional. The app remembers the address after a successful report, so it is already there next time.
9. Point at the question mark at the top right of the window. Under *What is sent?* you then read where your report goes and what the app sends along itself: the version, the operating system and the language, for example *Sent along: v2026.10.1 · Windows · English*.
10. Click *Send*. While sending, the button says *Sending…*.
11. You see *Thank you, your report has been sent.* If an issue on GitHub was made for your report, below it you see *Your report is now an issue on GitHub. You can read our reply there:* with the link to that issue. Click the link to open the issue in your browser, or keep it to look back later. Click *Close*.

## What the app sends along with an error

With *Something's not working* the app also sends the file type (for example IFC or Primavera P6), the number of tasks, the tab and your last edits. These are only types and numbers, such as *Changed: tasks (3)*. File names, task names and other content of your schedule are not sent.

If *Send an anonymized copy of the project* is on, a copy of your schedule goes along too. In it the tasks are called *Task 1*, *Task 2* and so on, and all other names, notes, descriptions, contact details and the logo are replaced or left out. Dates, durations, relations and calendars stay, so the makers can replay the error. Only the OpenAEC team can open this file; it never goes into a public issue. The box is checked by default. Uncheck it if you do not want to share the shape of your schedule either.

## Where your report goes

The app sends your report to Open Feedback Studio by OpenAEC. You do not need an account for that, also not on GitHub. The makers see your report in their overview. If the app is linked to GitHub there, Open Feedback Studio also turns it into a public issue on GitHub. With *Something's not working* the issue gets the label *bug*, with *Idea* the label *enhancement*. Under your answers there is then a line with the version of Open Planner Studio, your operating system and the language of the app.

## Pitfalls and what the app does then

**Your report can become public.** Do not put anything in it that you do not want to share. That also goes for the screenshot: the picture shows everything that is visible in the app at that moment, such as task names and resources of your project. The app makes the screenshot at the moment you turn on *Attach screenshot*. If the screen is not right yet, close the window, set the screen right, open the window again and click *Retake*. Use *Cover* to hide what you do not want to show.

**The screenshot is too large.** The app makes the screenshot smaller before sending. If it is still too large after that, your report goes without a picture. The thank-you screen then says *The screenshot was too large and was not sent.*

**The project file is too large.** If the packed copy of your schedule is larger than 2 MB, your report goes without a project file. The thank-you screen then says *The project file was not sent, for example because it is larger than 2 MB.*

**Sending does not work.** A message appears in the window and your text stays. There are four cases:

- *The report was not accepted.* Check the text and the email address. A report that is mostly links is refused.
- *You have sent many reports in a short time.* Try again in an hour.
- *Sending failed.* There is no connection or the server does not answer. Try again, or click *Open on GitHub*. That button is not there if an earlier attempt was uncertain (see below).
- *We are not sure whether your report arrived. Wait a minute and then send it again; if it is already there, we will see that automatically.* The connection dropped after the app had sent your report. Your text stays. There is no button *Open on GitHub*, because your report can still come in. That stays so until your report is sent or already received, also if you close the window in between and open it again.

**Your report is already received.** If you send a report that is already there, the form stays with this above it: *We have already received this report. Want to add something? Then change the text and send it again.* Your text stays and your email address is remembered. Click *Close* if you do not want to add anything; the form is empty next time. If you type something more, the message disappears and you can send again; the button is then called *Save and close* again and your text is kept.

**Open on GitHub.** This is the route without Open Feedback Studio. For this you do need an account on GitHub. Without a screenshot the GitHub page on which you create a new issue opens straight away in your browser, with your title and answers already filled in. If the page cannot be opened, a message appears and your text stays. With a screenshot you first see *Almost done — your screenshot is on the clipboard.* with four steps. If copying to the clipboard fails, the window says so (see below). Click *OK, go to GitHub*, click inside the large text area of the issue page and press Ctrl+V (Cmd+V on a Mac). Then click *Submit new issue* at the bottom. Only then is your report sent.

**Pasting does not work.** Sometimes the screenshot does not reach the clipboard. The window then says *Almost done. Your screenshot could not be copied to the clipboard.* Pasting is then no use. The screenshot is also saved as a file on your computer, and the window says which file to drag into the large text area on GitHub. In the desktop app that is a path. In the browser it is the file the app has downloaded: `feedback-` with a number and the extension `.png`, in your downloads folder. If the screenshot is on the clipboard but pasting still does not work, drag that same file into the text area.

**The screenshot fails.** It says *Screenshot capture failed. You can still send feedback without a screenshot.* The checkbox goes off and you can send your report without a picture.

**You close the window before you send.** If there is something in the form, the button at the bottom is called *Save and close*; with an empty form it is called *Close*. *Save and close*, the cross and Esc close the window, and your report is kept as a draft until you send it or click *Clear*. When you open the window again, the kind, your text, the email address and the screenshot with annotations are still there. The draft is kept as long as the app is open; after you quit the app it is gone. After a successful report the form is empty again. If you want to start over yourself, click *Clear* at the bottom left. The app first asks whether you want to clear everything. A click beside the window does not close it. While sending, Esc does not close the window.

## See also

- [Updating the app](docs://howto-app-bijwerken): before a report, check whether you have the latest version.
