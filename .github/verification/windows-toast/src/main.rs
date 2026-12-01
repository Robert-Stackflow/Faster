use std::time::{Duration, Instant};
use windows::core::HSTRING;
use windows::UI::Notifications::ToastNotificationManager;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app_id = HSTRING::from("com.cloudchewie.faster");
    let history = ToastNotificationManager::History()?;
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        let notifications = history.GetHistoryWithId(&app_id)?;
        for index in 0..notifications.Size()? {
            let xml = notifications.GetAt(index)?.Content()?.GetXml()?;
            if xml
                .to_string_lossy()
                .contains("Faster installed notification verification")
            {
                println!("Windows recorded the test notification for {app_id}");
                return Ok(());
            }
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    Err(format!("Windows history contains no test notification for {app_id}").into())
}
