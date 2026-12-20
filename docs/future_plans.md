# What we would build next

In the order we would do it:

1. **Test on real buses.** So far we have tested GPS on one phone with two tabs. Next is two phones on foot, then passengers on the expressway. The driver should never have to touch the phone.
2. **Sign-in for each bus.** Phones connect as guests today, so a stranger could report a fake bus. Each bus would get its own login.
3. **More buses at once.** With 600 simulated buses, about a quarter were not warned within about 8 seconds. Our new AWS account runs at most 10 copies of the Lambda at once. We would ask AWS for a higher limit and test again.
4. **A proper phone app.** The web page must stay open on the screen. An app could keep working in the background.
5. **More roads and languages.** We have one expressway and one Hindi message. Other foggy highways need their own road data, and drivers may prefer other languages.

## Who could use it

- **Bus companies**, to warn their own drivers and see their buses in the control room.
- **Highway authorities**, to learn quickly where traffic has stopped.

It works best when many vehicles on the same road use it, so we would start with one bus company on one route.