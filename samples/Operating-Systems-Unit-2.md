# Processes and Threads

A process is a program in execution. It includes the program code, the current activity represented by the program counter, the process stack and the data section.
Each process is represented in the operating system by a Process Control Block (PCB). The PCB stores the process state, program counter, CPU registers, scheduling information, memory-management information and I/O status information.
A process moves through several states during its lifetime: new, ready, running, waiting and terminated.
A thread is the basic unit of CPU utilization. Threads belonging to the same process share its code section, data section and open files, but each thread has its own program counter, register set and stack.
Multithreading improves responsiveness, resource sharing, economy and scalability on multicore systems.
A context switch is the act of saving the state of the current process and restoring the state of the next process. Context switch time is pure overhead because the system does no useful work while switching.

# CPU Scheduling Concepts

CPU scheduling decides which process in the ready queue is allocated the CPU next.
The dispatcher is the module that gives control of the CPU to the process selected by the short-term scheduler. Dispatch latency is the time the dispatcher takes to stop one process and start another.
Preemptive scheduling allows the operating system to take the CPU away from a running process, while non-preemptive scheduling lets a process keep the CPU until it terminates or blocks.
Scheduling criteria include CPU utilization, throughput, turnaround time, waiting time and response time.
Turnaround time is the interval from the time of submission of a process to the time of completion.
Waiting time is the total time a process spends waiting in the ready queue.
Response time is the time from submission of a request until the first response is produced, which matters most in interactive systems.

# Scheduling Algorithms

First-Come, First-Served (FCFS) scheduling allocates the CPU to processes in the order they arrive. FCFS is simple but suffers from the convoy effect, where short processes wait behind one long process.
Shortest-Job-First (SJF) scheduling picks the process with the smallest next CPU burst. SJF is provably optimal for minimizing average waiting time, but the length of the next CPU burst is hard to know in advance.
Shortest-Remaining-Time-First is the preemptive version of SJF.
Priority scheduling assigns each process a priority and allocates the CPU to the highest-priority process. A major problem with priority scheduling is starvation, where low-priority processes may never execute.
Aging is a technique that gradually increases the priority of processes that wait in the system for a long time, which solves starvation.
Round Robin (RR) scheduling gives each process a small unit of CPU time called a time quantum, usually 10 to 100 milliseconds. If the quantum is very large, Round Robin behaves like FCFS; if it is very small, context switch overhead dominates.
Multilevel queue scheduling partitions the ready queue into separate queues, such as foreground and background, each with its own scheduling algorithm.
Multilevel feedback queue scheduling allows a process to move between queues, so CPU-bound processes sink to lower queues and interactive processes stay in higher queues.

# Process Synchronization

A race condition occurs when several processes access and manipulate shared data concurrently and the outcome depends on the order of access.
The critical section is the segment of code in which a process accesses shared resources. A solution to the critical-section problem must satisfy mutual exclusion, progress and bounded waiting.
Mutual exclusion means that if one process is executing in its critical section, no other process can be executing in its critical section.
A semaphore is an integer variable that is accessed only through two atomic operations, wait() and signal(). A binary semaphore behaves like a mutex lock, while a counting semaphore can range over an unrestricted domain.
A mutex lock protects a critical section by requiring a process to acquire the lock before entering and release it when exiting.
A monitor is a high-level synchronization construct that allows only one process at a time to be active within it.
Classic synchronization problems include the bounded-buffer problem, the readers-writers problem and the dining-philosophers problem.

# Deadlocks

A deadlock is a situation in which a set of processes are blocked because each process is holding a resource and waiting for a resource held by another process.
Deadlock can arise only if four conditions hold simultaneously: mutual exclusion, hold and wait, no preemption and circular wait.
A resource-allocation graph is used to describe deadlocks; a cycle in the graph indicates a possible deadlock.
Deadlock prevention ensures that at least one of the four necessary conditions cannot hold.
Deadlock avoidance requires advance information about resource usage. The Banker's algorithm is a deadlock avoidance algorithm that grants a request only if the system remains in a safe state.
A safe state is a state in which the system can allocate resources to each process in some order and still avoid deadlock.
Deadlock detection allows the system to enter a deadlock state, detects it, and then recovers by terminating processes or preempting resources.

# Memory Management

Logical address is the address generated by the CPU, while physical address is the address seen by the memory unit. The Memory Management Unit (MMU) maps logical addresses to physical addresses at run time.
Contiguous memory allocation places each process in a single contiguous section of memory. Allocation strategies include first fit, best fit and worst fit.
External fragmentation exists when enough total memory space exists to satisfy a request but the available spaces are not contiguous.
Internal fragmentation is unused memory that is internal to an allocated partition.
Paging is a memory-management scheme that permits the physical address space of a process to be non-contiguous. Paging avoids external fragmentation.
In paging, physical memory is divided into fixed-sized blocks called frames, and logical memory is divided into blocks of the same size called pages.
The page table contains the base address of each page in physical memory. Every logical address is divided into a page number and a page offset.
A Translation Lookaside Buffer (TLB) is a small, fast hardware cache that stores recent page-table entries to speed up address translation.
Segmentation is a memory-management scheme that supports the programmer's view of memory as a collection of variable-sized segments such as code, stack and heap.

# Virtual Memory

Virtual memory is a technique that allows the execution of processes that are not completely in memory, so programs can be larger than physical memory.
Demand paging loads pages only when they are needed during execution.
A page fault occurs when a process tries to access a page that is not currently in memory; the operating system must then bring the page in from secondary storage.
Page replacement algorithms decide which page to evict when no free frame is available.
FIFO page replacement evicts the oldest page in memory. FIFO can suffer from Belady's anomaly, where increasing the number of frames increases the number of page faults.
The Optimal page replacement algorithm replaces the page that will not be used for the longest period of time. It gives the lowest page-fault rate but is impossible to implement because it requires future knowledge.
LRU (Least Recently Used) page replacement replaces the page that has not been used for the longest period of time.
Thrashing occurs when a process spends more time paging than executing, usually because it does not have enough frames for its working set.
The working-set model uses the set of pages referenced in the most recent window of time to estimate how many frames a process needs.
